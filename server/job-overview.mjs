import {sql} from 'drizzle-orm'
import {z} from 'zod'

const pageSize=40
const query=z.object({
  search:z.string().trim().max(180).default(''),
  type:z.enum(['all','archive','ai','delivery','index','video','recognition','photo']).default('all'),
  group:z.enum(['all','active','attention','complete']).default('active'),
  page:z.coerce.number().int().min(0).max(100000).default(0)
})

export function registerJobOverview(app,db,user,fail){
  const path='/api/organizations/:id/jobs'
  async function member(tx,actor,org,writing=false){
    const row=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE u.id=${actor.id} AND m.org_id=${org} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
    if(!row)fail(403,'Нет доступа к заданиям организации.')
    if(writing && !['admin','editor','approver'].includes(row.role))fail(403,'Недостаточно прав для изменения задания.')
    return row.role
  }
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.id,q=query.parse(req.query)
    return db.transaction(async tx=>{
      const role=await member(tx,actor,org)
      const canEdit=['admin','approver','editor'].includes(role)
      const {rows}=await tx.execute(sql`WITH jobs AS (
        SELECT 'ai' AS type,j.id,j.state,coalesce(j.payload->>'title',j.payload->>'query',j.payload->>'action') AS title,
          j.updated_at AS updated,j.next_at AS scheduled,j.attempts,NULL::uuid AS material,NULL::uuid AS asset,NULL::text AS channel,
          NULL::text AS kind,NULL::int AS start_ms,NULL::int AS end_ms,j.detail
        FROM deferred_editor_ai j WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'archive',j.id,j.state,j.file_name,j.updated_at,NULL,NULL,NULL,NULL,c.platform,NULL,NULL,NULL,
          concat('Обработано ',j.processed,' из ',j.total,'. Добавлено ',j.added,', дубликатов ',j.processed-j.added,'. ',j.error)
        FROM archive_import_jobs j JOIN channels c ON c.id=j.channel_id AND c.org_id=j.org_id
        WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'delivery',d.id,CASE WHEN d.state='sending' AND d.started_at<now()-interval '2 minutes' THEN 'unknown' ELSE d.state END,
          m.title,coalesce(d.reconciled_at,d.cancelled_at,d.posted_at,d.started_at,d.requested_at),NULL,NULL,
          m.id,NULL,c.platform,NULL,NULL,NULL,d.detail
        FROM channel_deliveries d JOIN materials m ON m.id=d.material_id JOIN channels c ON c.id=d.channel_id AND c.org_id=m.org_id
        WHERE m.org_id=${org}
        UNION ALL
        SELECT 'index',j.actor_id,j.state,'Индекс документов',NULL,j.next_at,NULL,NULL,NULL,NULL,NULL,NULL,NULL,j.detail
        FROM knowledge_index_jobs j WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'video',v.id,v.state,a.name,v.created_at,NULL,NULL,NULL,a.id,NULL,v.kind,v.start_ms,v.end_ms,v.error
        FROM video_exports v JOIN assets a ON a.id=v.asset_id WHERE a.org_id=${org}
        UNION ALL
        SELECT 'recognition',r.id,r.state,a.name,r.updated_at,r.next_at,r.attempts,NULL,a.id,NULL,r.kind,NULL,NULL,r.detail
        FROM asset_recognition_jobs r JOIN assets a ON a.id=r.asset_id WHERE a.org_id=${org}
        UNION ALL
        SELECT 'photo',j.id,j.state,a.name,j.updated_at,NULL,NULL,NULL,a.id,NULL,NULL,NULL,NULL,j.error
        FROM photo_export_jobs j JOIN assets a ON a.id=j.asset_id WHERE a.org_id=${org}
      ) SELECT jobs.*,CASE WHEN type='photo' AND state='ready' THEN
        (SELECT p.variant_id FROM photo_export_jobs p WHERE p.id=jobs.id) END AS variant FROM jobs WHERE (${q.type}='all' OR type=${q.type}) AND
        (${q.search}='' OR id::text=lower(${q.search}) OR strpos(lower(title),lower(${q.search}))>0) AND
        CASE ${q.group}::text WHEN 'active' THEN state IN ('queued','waiting','running','paused','sending','unknown')
        WHEN 'attention' THEN state IN ('unknown','manual','failed')
        WHEN 'complete' THEN state IN ('done','ready','sent','cancelled') ELSE true END
        ORDER BY coalesce(updated,scheduled) DESC NULLS LAST,type,id LIMIT ${pageSize+1} OFFSET ${q.page*pageSize}`)
      return {role,rows:rows.slice(0,pageSize),hasMore:rows.length>pageSize}
    })
  })
  app.get(path+'/ai/:job/history',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.job)
    const page=z.coerce.number().int().min(0).max(100000).default(0).parse(req.query.page)
    return db.transaction(async tx=>{
      await member(tx,actor,org,true)
      if(!(await tx.execute(sql`SELECT 1 FROM deferred_editor_ai WHERE id=${id} AND org_id=${org} AND actor_id=${actor.id}`)).rowCount)
        fail(404,'Задание недоступно.')
      const {rows}=await tx.execute(sql`SELECT id,state,attempt,happened_at FROM deferred_job_events
        WHERE job_id=${id} ORDER BY id DESC LIMIT ${pageSize+1} OFFSET ${page*pageSize}`)
      return {rows:rows.slice(0,pageSize),hasMore:rows.length>pageSize}
    })
  })
  app.post(path+'/ai/:job',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.job)
    const {action}=z.strictObject({action:z.enum(['pause','resume','retry'])}).parse(req.body)
    const from={pause:'waiting',resume:'paused',retry:'failed'}[action],to=action==='pause'?'paused':'waiting'
    try{
      return await db.transaction(async tx=>{
        await member(tx,actor,org,true)
        const job=(await tx.execute(sql`SELECT state FROM deferred_editor_ai WHERE id=${id} AND org_id=${org}
          AND actor_id=${actor.id} FOR UPDATE`)).rows[0]
        if(!job)fail(404,'Задание недоступно.')
        if(job.state!==from)fail(409,'Состояние задания изменилось. Обновите список.')
        await tx.execute(sql`UPDATE deferred_editor_ai SET state=${to},updated_at=now(),
          next_at=CASE WHEN ${action}='retry' THEN now() ELSE next_at END,
          detail=CASE WHEN ${action}='retry' THEN NULL ELSE detail END WHERE id=${id}`)
        return {state:to}
      })
    }catch(error){
      if(error.code==='23505' || error.cause?.code==='23505')fail(409,'Такой запрос уже находится в очереди.')
      throw error
    }
  })
}
