import {registerJobCommands} from './job-commands.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const pageSize=40
const query=z.object({
  search:z.string().trim().max(180).default(''),
  type:z.enum(['all','archive','ai','delivery','index','video','recognition','photo','monitor','process','image']).default('all'),
  group:z.enum(['all','active','attention','complete']).default('active'),
  page:z.coerce.number().int().min(0).max(100000).default(0)
})

export function registerJobOverview(app,db,user,fail){
  const path='/api/organizations/:id/jobs'
  async function member(tx,actor,org,writing=false){
    const row=(await tx.execute(sql`SELECT m.role,m.role='admin' AND NOT m.delegated_admin AS owner FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE u.id=${actor.id} AND m.org_id=${org} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
    if(!row)fail(403,'Нет доступа к заданиям организации.')
    if(writing && !['admin','editor','approver'].includes(row.role))fail(403,'Недостаточно прав для изменения задания.')
    return row
  }
  registerJobCommands(app,db,user,fail,member,path)
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.id,q=query.parse(req.query)
    return db.transaction(async tx=>{
      const {role,owner}=await member(tx,actor,org)
      const canEdit=['admin','approver','editor'].includes(role)
      const {rows}=await tx.execute(sql`WITH jobs AS (
        SELECT 'ai' AS type,j.id,CASE WHEN j.on_hold THEN 'paused' ELSE j.state END AS state,coalesce(j.payload->>'title',j.payload->>'query',j.payload->>'action') AS title,
          j.updated_at AS updated,j.next_at AS scheduled,j.attempts,NULL::uuid AS material,NULL::uuid AS asset,NULL::text AS channel,
          NULL::text AS kind,NULL::int AS start_ms,NULL::int AS end_ms,j.detail,j.priority,j.on_hold
        FROM deferred_editor_ai j WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'archive',j.id,CASE WHEN j.on_hold THEN 'paused' ELSE j.state END,j.file_name,j.updated_at,NULL,NULL,NULL,NULL,c.platform,NULL,NULL,NULL,
          concat('Обработано ',j.processed,' из ',j.total,'. Добавлено ',j.added,', дубликатов ',j.processed-j.added,'. ',j.error),j.priority,j.on_hold
        FROM archive_import_jobs j JOIN channels c ON c.id=j.channel_id AND c.org_id=j.org_id
        WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'delivery',d.id,CASE WHEN d.on_hold AND d.state='queued' THEN 'paused' WHEN d.state='sending' AND d.started_at<now()-interval '2 minutes' THEN 'unknown' ELSE d.state END,
          m.title,coalesce(d.reconciled_at,d.cancelled_at,d.posted_at,d.started_at,d.requested_at),NULL,NULL,
          m.id,NULL,c.platform,NULL,NULL,NULL,d.detail,d.priority,d.on_hold
        FROM channel_deliveries d JOIN materials m ON m.id=d.material_id JOIN channels c ON c.id=d.channel_id AND c.org_id=m.org_id
        WHERE m.org_id=${org}
        UNION ALL
        SELECT 'index',j.actor_id,CASE WHEN j.on_hold THEN 'paused' ELSE j.state END,'Индекс документов',NULL,j.next_at,NULL,NULL,NULL,NULL,NULL,NULL,NULL,j.detail,j.priority,j.on_hold
        FROM knowledge_index_jobs j WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'video',v.id,CASE WHEN v.on_hold THEN 'paused' ELSE v.state END,a.name,v.created_at,NULL,NULL,NULL,a.id,NULL,v.kind,v.start_ms,v.end_ms,v.error,v.priority,v.on_hold
        FROM video_exports v JOIN assets a ON a.id=v.asset_id WHERE a.org_id=${org}
        UNION ALL
        SELECT 'recognition',r.id,CASE WHEN r.on_hold THEN 'paused' ELSE r.state END,a.name,r.updated_at,r.next_at,r.attempts,NULL,a.id,NULL,r.kind,NULL,NULL,r.detail,r.priority,r.on_hold
        FROM asset_recognition_jobs r JOIN assets a ON a.id=r.asset_id WHERE a.org_id=${org}
        UNION ALL
        SELECT 'photo',j.id,CASE WHEN j.on_hold THEN 'paused' ELSE j.state END,a.name,j.updated_at,NULL,NULL,NULL,a.id,NULL,NULL,NULL,NULL,j.error,j.priority,j.on_hold
        FROM photo_export_jobs j JOIN assets a ON a.id=j.asset_id WHERE a.org_id=${org}
        UNION ALL
        SELECT 'image',j.id,CASE WHEN j.on_hold THEN 'paused' ELSE j.state END,left(j.prompt,120),j.created_at,NULL,NULL,NULL,j.asset_id,NULL,NULL,NULL,NULL,j.error,j.priority,j.on_hold
        FROM local_image_jobs j WHERE ${canEdit} AND j.org_id=${org} AND j.actor_id=${actor.id}
        UNION ALL
        SELECT 'monitor',s.id,CASE WHEN s.on_hold AND s.poll_state<>'cancelled' THEN 'paused' WHEN s.poll_minutes>0 AND s.enabled AND s.poll_state='done' THEN 'waiting' ELSE s.poll_state END,s.title,s.poll_checked_at,s.next_poll_at,NULL,NULL,NULL,NULL,NULL,NULL,NULL,s.poll_result,s.priority,s.on_hold
        FROM feed_sources s WHERE s.org_id=${org} AND (s.poll_minutes>0 OR s.poll_requested OR s.poll_state<>'waiting')
        UNION ALL
        SELECT 'process',r.id,CASE WHEN r.cancelled THEN 'cancelled' WHEN r.paused THEN 'paused' WHEN summary.failed THEN 'failed' WHEN summary.waiting THEN 'waiting'
          WHEN summary.active THEN 'running' WHEN summary.warnings THEN 'continued' ELSE 'done' END,r.blueprint->>'name',r.created_at,NULL,NULL,r.source_material_id,NULL,NULL,NULL,NULL,NULL,
          CASE WHEN summary.waiting THEN 'Ожидает согласования' ELSE '' END,r.priority,r.paused
        FROM editorial_process_runs r CROSS JOIN LATERAL (SELECT bool_or(value->>'status'='failed') AS failed,bool_or(value->>'status' IN ('continued','stopped')) AS warnings,
          bool_or(value->>'status'='waiting') AS waiting,bool_or(value->>'status' IN ('running','queued','deferred','pending')) AS active FROM jsonb_each(r.state)) summary WHERE r.org_id=${org}
      ) SELECT jobs.*,CASE WHEN type='photo' AND state='ready' THEN
        (SELECT p.variant_id FROM photo_export_jobs p WHERE p.id=jobs.id) END AS variant FROM jobs WHERE (state NOT IN ('done','ready','sent','cancelled','continued','failed') OR
        coalesce(updated,scheduled,now())>=coalesce((SELECT now()-days*interval '1 day' FROM job_retention_rules WHERE org_id=${org}),'-infinity'::timestamptz)) AND (${q.type}='all' OR type=${q.type}) AND
        (${q.search}='' OR id::text=lower(${q.search}) OR strpos(lower(title),lower(${q.search}))>0) AND
        CASE ${q.group}::text WHEN 'active' THEN state IN ('queued','waiting','running','paused','sending','unknown')
        WHEN 'attention' THEN state IN ('unknown','manual','failed','continued')
        WHEN 'complete' THEN state IN ('done','ready','sent','cancelled') ELSE true END
        ORDER BY coalesce(updated,scheduled) DESC NULLS LAST,type,id LIMIT ${pageSize+1} OFFSET ${q.page*pageSize}`)
      const overview=owner?(await tx.execute(sql`SELECT (SELECT sum(tokens) FROM ai_operations WHERE org_id=${org})::text AS tokens,
        (SELECT count(*) FROM ai_operations WHERE org_id=${org} AND tokens IS NULL)::int AS unknown_usage,
        (SELECT count(*) FROM production_tasks WHERE org_id=${org} AND state<>'done')::int AS open_tasks,
        (SELECT count(*) FROM editorial_process_runs r CROSS JOIN LATERAL jsonb_each(r.state) step WHERE r.org_id=${org} AND step.value->>'status'='waiting')::int AS approvals,
        (SELECT count(*) FROM automation_switches s WHERE NOT s.enabled AND (s.scope_type='global' OR (s.scope_type='organization' AND s.scope_id=${org}) OR (s.scope_type='channel' AND s.scope_id IN (SELECT id FROM channels WHERE org_id=${org})) OR (s.scope_type='scenario' AND s.scope_id IN (SELECT id::text FROM editorial_processes WHERE org_id=${org}))))::int AS blocks,
        (SELECT days FROM job_retention_rules WHERE org_id=${org}) AS retention`)).rows[0]:null
      return {overview,role,rows:rows.slice(0,pageSize),hasMore:rows.length>pageSize}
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
