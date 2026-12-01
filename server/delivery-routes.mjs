import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerDeliveryRoutes(app,db,user,fail) {
  const staleSend=sql`state='sending' AND started_at<now()-interval '2 minutes'`
  function globalAdmin(actor) {
    return sql`NOT EXISTS(SELECT 1 FROM organizations o WHERE NOT EXISTS(
      SELECT 1 FROM memberships m WHERE m.org_id=o.id AND m.user_id=${actor.id} AND m.role='admin'))`
  }
  app.get('/api/organizations/:id/delivery-connections',async req=>{
    const actor=await user(req),org=z.string().parse(req.params.id)
    const rows=(await db.execute(sql`WITH live AS (
      SELECT connections FROM delivery_worker_presence WHERE seen_at>now()-interval '90 seconds'
    ) SELECT c.id,c.external_id,c.org_id,c.platform,m.role,CASE WHEN c.platform NOT IN ('telegram','vk','max') THEN 'manual'
      WHEN NOT EXISTS(SELECT 1 FROM live) THEN 'unknown'
      WHEN c.external_id IS NOT NULL AND EXISTS(SELECT 1 FROM live
        WHERE connections @> jsonb_build_array(jsonb_build_object('channel',c.id,'target',c.external_id))) THEN 'configured'
      ELSE 'manual' END AS state FROM channels c JOIN memberships m ON m.org_id=c.org_id
      WHERE c.org_id=${org} AND m.user_id=${actor.id} ORDER BY c.id`)).rows
    return rows.map(({id,external_id,org_id,platform,role,state})=>{
      const p=platform.toUpperCase(),s=org_id.toUpperCase()
      const linked=Boolean(external_id && process.env[p+'_TOKEN_'+s] && process.env[p+'_TARGET_'+s]===external_id)
      const allowed=k=>linked && process.env[k+'_'+p+'_ENABLED_'+s]==='true'
      return {id,state,policyEditable:role==='admin',operations:{delivery:state==='configured',edit:allowed('EDIT'),withdraw:allowed('WITHDRAW'),
        compare:platform!=='telegram' && allowed('SYNC'),archive:platform!=='telegram' && allowed('ARCHIVE'),statistics:platform==='telegram'?Boolean(process.env['TELEGRAM_OBSERVATION_SECRET_'+s] && process.env['TELEGRAM_TARGET_'+s]===external_id):allowed('STATISTICS'),
        audience:allowed('AUDIENCE')}}
    })
  })
  app.put('/api/organizations/:id/delivery-policy',async req=>{
    const actor=await user(req),org=req.params.id
    const p=z.object({rubric:z.string().trim().max(160),grace:z.number().int().min(1).max(10080),action:z.enum(['review','skip','send'])}).parse(req.body)
    const result=await db.execute(sql`INSERT INTO delivery_rubric_policies(org_id,rubric,grace_minutes,action)
      SELECT ${org},${p.rubric},${p.grace},${p.action} WHERE EXISTS(SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin')
      ON CONFLICT(org_id,rubric) DO UPDATE SET grace_minutes=excluded.grace_minutes,action=excluded.action RETURNING rubric`)
    if(!result.rowCount)fail(403,'Требуются права администратора учреждения.')
    return {ok:true}
  })
  app.get('/api/delivery-control',async req=>{
    const actor=await user(req)
    return (await db.execute(sql`SELECT paused,revision,(SELECT recovery_id FROM restore_delivery_guard WHERE singleton) AS "recoveryId",${globalAdmin(actor)} AS editable FROM delivery_control`)).rows[0]
  })
  app.put('/api/delivery-control',async req=>{
    const actor=await user(req)
    const input=z.object({paused:z.boolean(),revision:z.number().int().positive()}).parse(req.body)
    const row=(await db.execute(sql`UPDATE delivery_control SET paused=${input.paused},revision=revision+1,
      updated_by=${actor.id},updated_at=now() WHERE ${globalAdmin(actor)} AND revision=${input.revision} AND (${input.paused} OR EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL))
      RETURNING paused,revision,true AS editable`)).rows[0]
    if(row)return row
    if(!(await db.execute(sql`SELECT ${globalAdmin(actor)} AS allowed`)).rows[0].allowed)fail(403,'Требуются права администратора всех организаций')
    if(!input.paused && (await db.execute(sql`SELECT recovery_id FROM restore_delivery_guard WHERE singleton`)).rows[0]?.recovery_id)
      fail(409,'После восстановления требуется сверка доставок.')
    fail(409,'Настройка изменилась. Обновите страницу.')
  })
  app.get('/api/posts/:id/deliveries',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    return (await db.execute(sql`SELECT d.id,d.channel_id,d.revision,
      CASE WHEN ${staleSend} THEN 'unknown' ELSE d.state END AS state,d.dispatch_at,d.after_channel,d.expires_at,d.next_attempt_at,d.attempts,d.publication_url,d.cancel_reason,d.message_ids,d.external_id,d.posted_at,
      CASE WHEN ${staleSend} THEN 'Обработчик не записал результат' ELSE d.detail END AS detail FROM channel_deliveries d
      JOIN materials p ON p.id=d.material_id JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}
      WHERE p.id=${id} ORDER BY d.requested_at DESC,d.id`)).rows
  })
  app.post('/api/posts/:id/deliveries',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const {revision,channel,when,at,after}=z.object({revision:z.number().int().positive(),channel:z.string().min(1),
      when:z.enum(['calendar','now','at']).default('calendar'),at:z.iso.datetime().optional(),after:z.string().optional()}).parse(req.body)
    if(when==='at' && !at)fail(422,'Укажите время доставки.')
    if(after===channel)fail(422,'Канал не может ожидать самого себя.')
    return db.transaction(async tx=>{
      const post=(await tx.execute(sql`SELECT p.*,m.role FROM materials p JOIN memberships m ON m.org_id=p.org_id
        WHERE p.id=${id} AND m.user_id=${actor.id} FOR UPDATE OF p FOR SHARE OF m`)).rows[0]
      if(!post || !['admin','approver'].includes(post.role))fail(403,'Недостаточно прав для доставки')
      if(post.revision!==revision || post.content.status!=='ready' || post.content.placed?.includes(channel))
        fail(409,'Требуется согласованная версия без размещения в этом канале')
      const target=(await tx.execute(sql`SELECT platform,external_id FROM channels WHERE id=${channel} AND org_id=${post.org_id} FOR SHARE`)).rows[0]
      if(!target || !post.content.platforms.includes(target.platform) || !['telegram','vk','max'].includes(target.platform))
        fail(422,'Для этой площадки доступна ручная выдача')
      if(after){
        const previous=await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${post.org_id} AND id=${after}
          AND ${JSON.stringify(post.content.platforms)}::jsonb ? platform`)
        if(!previous.rowCount)fail(422,'Предыдущий канал отсутствует в согласованной версии.')
        const cycle=await tx.execute(sql`WITH RECURSIVE links(ch) AS (
          SELECT ${after}::text UNION SELECT d.after_channel FROM channel_deliveries d JOIN links ON links.ch=d.channel_id
          WHERE d.material_id=${id} AND d.revision=${revision} AND d.state='queued' AND d.after_channel IS NOT NULL)
          SELECT 1 FROM links WHERE ch=${channel}`)
        if(cycle.rowCount)fail(422,'Такой порядок создаёт цикл ожидания.')
      }
      const policy=(await tx.execute(sql`SELECT * FROM delivery_rubric_policies WHERE org_id=${post.org_id} AND rubric=${post.content.tag ?? ''}`)).rows[0]
      const dispatch=when==='now'?sql`now()`:when==='at'?sql`${at}::timestamptz`:sql`NULL::timestamptz`
      const planned=post.planned_on?sql`(${post.planned_on}::date+coalesce(nullif(${post.content.time ?? ''},''),'00:00')::time) AT TIME ZONE 'Europe/Moscow'`:sql`now()`
      const unresolved=await tx.execute(sql`SELECT 1 FROM channel_deliveries WHERE material_id=${id} AND channel_id=${channel} AND state IN ('sending','unknown')`)
      if(unresolved.rowCount)fail(409,'Предыдущая отправка требует сверки')
      return (await tx.execute(sql`INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,target,dispatch_at,after_channel,expires_at,overdue_action)
        VALUES(${randomUUID()},${id},${revision},${channel},${actor.id},${target.external_id},${dispatch},${after??null},
          coalesce(${dispatch},${planned}) + (${policy?.grace_minutes??null}::int * interval '1 minute'),${policy?.action??'review'})
        ON CONFLICT(material_id,revision,channel_id) WHERE state='queued'
        DO UPDATE SET channel_id=excluded.channel_id RETURNING id,state`)).rows[0]
    })
  })
  app.post('/api/posts/:id/deliveries/:job/reconcile',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),job=z.uuid().parse(req.params.job)
    const input=z.discriminatedUnion('outcome',[
      z.object({outcome:z.literal('absent'),note:z.string().trim().min(1).max(1000)}),
      z.object({outcome:z.literal('published'),note:z.string().trim().min(1).max(1000),externalId:z.string().trim().min(1).max(200),at:z.iso.datetime()})
    ]).parse(req.body)
    return db.transaction(async tx=>{
      const post=(await tx.execute(sql`SELECT p.* FROM materials p JOIN memberships m ON m.org_id=p.org_id
        WHERE p.id=${id} AND m.user_id=${actor.id} AND m.role IN ('admin','approver') FOR UPDATE OF p FOR SHARE OF m`)).rows[0]
      if(!post)fail(403,'Недостаточно прав для сверки')
      const published=input.outcome==='published'
      const result=(await tx.execute(sql`UPDATE channel_deliveries SET state=${published?'sent':'failed'},
        detail=${published?'Размещение подтверждено при сверке':'При сверке публикация не найдена'},
        external_id=${published?input.externalId:null},posted_at=${published?input.at:null},
        reconciled_by=${actor.id},reconciled_at=now(),reconciliation_note=${input.note}
        WHERE id=${job} AND material_id=${id} AND (state='unknown' OR (${staleSend})) RETURNING revision,channel_id,state`)).rows[0]
      if(!result)fail(409,'Задание уже обработано или недоступно для сверки')
      if(published && post.revision===result.revision){
        const content=post.content
        content.placed=[...new Set([...(content.placed ?? []),result.channel_id])]
        if(content.placed.length===content.platforms.length)content.status='published'
        await tx.execute(sql`UPDATE materials SET content=${JSON.stringify(content)}::jsonb WHERE id=${id}`)
      }
      return result
    })
  })
  app.post('/api/posts/:id/deliveries/:job/cancel',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),job=z.uuid().parse(req.params.job)
    return db.transaction(async tx=>{
      const row=(await tx.execute(sql`SELECT d.id,d.state FROM channel_deliveries d JOIN materials p ON p.id=d.material_id
        JOIN memberships m ON m.org_id=p.org_id WHERE d.id=${job} AND p.id=${id} AND m.user_id=${actor.id}
        AND m.role IN ('admin','approver') FOR UPDATE OF d FOR SHARE OF m`)).rows[0]
      if(!row)fail(404,'Задание недоступно')
      if(row.state==='cancelled')return row
      if(row.state!=='queued')fail(409,'Доставка уже началась')
      return (await tx.execute(sql`UPDATE channel_deliveries SET state='cancelled',cancel_reason='user',
        cancelled_at=now(),cancelled_by=${actor.id} WHERE id=${job} RETURNING id,state`)).rows[0]
    })
  })
}
