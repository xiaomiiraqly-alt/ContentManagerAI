import {randomUUID} from 'node:crypto'
import {ensurePublicationAllowed} from './data-policy.mjs'
import {sql} from 'drizzle-orm'

export async function enqueueApprovedDelivery(tx,{id,revision,actor,channel,when='calendar',at,after},fail){
    if(when==='at' && !at)fail(422,'Укажите время доставки.')
    if(after===channel)fail(422,'Канал не может ожидать самого себя.')

      const post=(await tx.execute(sql`SELECT p.*,m.role FROM materials p JOIN memberships m ON m.org_id=p.org_id JOIN users u ON u.id=m.user_id AND NOT u.disabled
        WHERE p.id=${id} AND m.user_id=${actor.id} FOR UPDATE OF p FOR SHARE OF m,u`)).rows[0]
      if(!post || !['admin','approver'].includes(post.role))fail(403,'Недостаточно прав для доставки')
      if(post.revision!==revision || post.content.status!=='ready' || post.content.placed?.includes(channel))
        fail(409,'Требуется согласованная версия без размещения в этом канале')
      if(!(await tx.execute(sql`SELECT 1 FROM material_approvals WHERE material_id=${id} AND revision=${revision} FOR SHARE`)).rowCount)
        fail(409,'Согласованный снимок недоступен')
      await ensurePublicationAllowed(tx,post,fail)
      const target=(await tx.execute(sql`SELECT platform,network,external_id FROM channels WHERE id=${channel} AND org_id=${post.org_id} FOR SHARE`)).rows[0]
      if(!target || !post.content.platforms.includes(target.platform) || !['telegram','vk','max'].includes(target.network))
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
      const schedule=post.content.channelSchedule?.[target.platform]
      const calendar=schedule?.date?sql`(${schedule.date}::date+coalesce(nullif(${schedule.time??''},''),'00:00')::time) AT TIME ZONE 'Europe/Moscow'`:sql`NULL::timestamptz`
      const dispatch=when==='now'?sql`now()`:when==='at'?sql`${at}::timestamptz`:calendar
      const planned=post.planned_on?sql`(${post.planned_on}::date+coalesce(nullif(${post.content.time ?? ''},''),'00:00')::time) AT TIME ZONE 'Europe/Moscow'`:sql`now()`
      const unresolved=await tx.execute(sql`SELECT 1 FROM channel_deliveries WHERE material_id=${id} AND channel_id=${channel} AND state IN ('sending','unknown')`)
      if(unresolved.rowCount)fail(409,'Предыдущая отправка требует сверки')
      return (await tx.execute(sql`INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,target,dispatch_at,after_channel,expires_at,overdue_action,reschedule_minutes)
        VALUES(${randomUUID()},${id},${revision},${channel},${actor.id},${target.external_id},${dispatch},${after??null},
          coalesce(${dispatch},${planned}) + (${policy?.grace_minutes??null}::int * interval '1 minute'),${policy?.action??'review'},${policy?.reschedule_minutes??60})
        ON CONFLICT(material_id,revision,channel_id) WHERE state='queued'
        DO UPDATE SET channel_id=excluded.channel_id RETURNING id,state`)).rows[0]
}
