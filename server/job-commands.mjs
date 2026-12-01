import {controlFeed,controlProcess} from './managed-process-jobs.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const sources={archive:'archive_import_jobs',ai:'deferred_editor_ai',recognition:'asset_recognition_jobs',
  photo:'photo_export_jobs',video:'video_exports',image:'local_image_jobs',index:'knowledge_index_jobs',delivery:'channel_deliveries'}

export function registerJobCommands(app,db,user,fail,member,path){
  app.put(path+'/:kind/:job/control',async req=>{
    const actor=await user(req),org=req.params.id,kind=z.enum([...Object.keys(sources),'process','monitor']).parse(req.params.kind),id=z.uuid().parse(req.params.job)
    const {action,priority}=z.object({action:z.enum(['pause','resume','priority','cancel','retry']),priority:z.number().int().min(-1).max(1).optional()}).parse(req.body)
    const table=sql.identifier(sources[kind]||'unused'),pk=sql.identifier(kind==='index'?'actor_id':'id')
    const guard=['recognition','photo','video'].includes(kind)?sql`j.asset_id IN (SELECT id FROM assets WHERE org_id=${org})`:
      kind==='delivery'?sql`j.channel_id IN (SELECT id FROM channels WHERE org_id=${org})`:
      sql`j.org_id=${org} AND j.actor_id=${actor.id}`
    return db.transaction(async tx=>{
      const role=await member(tx,actor,org,true)
      if(action==='priority' && priority==null)fail(422,'Укажите приоритет')
      if(kind==='process')return controlProcess(tx,{org,id,action,priority},fail)
      if(kind==='monitor')return controlFeed(tx,{org,id,actor,action,priority},fail)
      if(kind==='delivery' && !['approver','admin'].includes(role))fail(403,'Требуются права согласования')
      const row=(await tx.execute(sql`SELECT state,on_hold FROM ${table} j WHERE j.${pk}=${id} AND ${guard} FOR UPDATE OF j`)).rows[0]
      if(!row)fail(404,'Задание недоступно')
      let update
      if(['cancel','retry'].includes(action)){
        if(!['video','image','index'].includes(kind))fail(422,'Используйте профильную команду для этого типа')
        if(action==='retry'?!['failed','cancelled'].includes(row.state):!['waiting','queued'].includes(row.state))fail(409,'Состояние задания изменилось')
        update=sql`state=${action==='cancel'?'cancelled':kind==='index'?'waiting':'queued'},on_hold=false`
      }else{
        if(!['queued','waiting'].includes(row.state))fail(409,'Задание уже выполняется или завершено')
        if(action==='priority' && priority==null)fail(422,'Укажите приоритет')
        update=action==='priority'?sql`priority=${priority}`:sql`on_hold=${action==='pause'}`
      }
      await tx.execute(sql`UPDATE ${table} j SET ${update} WHERE j.${pk}=${id} AND ${guard}`)
      return {ok:true}
    })
  })
  app.get(path+'/events',async req=>{
    const actor=await user(req),org=req.params.id,page=z.coerce.number().int().min(0).max(100000).default(0).parse(req.query.page)
    return db.transaction(async tx=>{
      const role=await member(tx,actor,org)
      const rows=(await tx.execute(sql`SELECT id,kind,job_id,state,happened_at FROM operations_job_events
        WHERE org_id=${org} AND (NOT private OR (actor_id=${actor.id} AND ${role!=='viewer'}))
        ORDER BY id DESC LIMIT 41 OFFSET ${40*page}`)).rows
      return {rows:rows.slice(0,40),hasMore:rows.length>40}
    })
  })
  app.put(path+'/retention',async req=>{
    const actor=await user(req),org=req.params.id,days=z.number().int().min(7).max(730).parse(req.body.days)
    return db.transaction(async tx=>{
      if(await member(tx,actor,org,true)!=='admin')fail(403,'Требуются права администратора учреждения')
      await tx.execute(sql`INSERT INTO job_retention_rules VALUES(${org},${days}) ON CONFLICT(org_id) DO UPDATE SET days=excluded.days`)
      return {days}
    })
  })
}

export async function registerJobRetention(boss,pool){
  const queue='editorial-job-retention'
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    await pool.query("DELETE FROM operations_job_events e USING job_retention_rules r WHERE r.org_id=e.org_id AND e.happened_at<now()-r.days*interval '1 day'")
    for(const table of ['deferred_editor_ai','archive_import_jobs']){
      await pool.query(`DELETE FROM ${table} j USING job_retention_rules r WHERE j.org_id=r.org_id AND j.state IN ('done','cancelled','failed') AND j.updated_at<now()-r.days*interval '1 day'`)
    }
  })
  await boss.schedule(queue,'32 2 * * *')
}
