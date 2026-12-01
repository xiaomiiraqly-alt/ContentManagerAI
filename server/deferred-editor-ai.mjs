import {runSourceSearch} from './source-search.mjs'
import {randomUUID} from 'node:crypto'
import {tagAiOperation} from './data-policy.mjs'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {z} from 'zod'
import {runEditorialAi,aiInputHash} from './editorial-ai.mjs'

const canEdit=sql`m.role IN ('editor','approver','admin') AND NOT u.disabled`
export async function enqueueEditorAi(db,actor,input,retryAt){
  const hash=aiInputHash(input)
  return db.transaction(async tx=>{
    const publicPackage=input.allowExternal===true && !input.materialContext && !input.evidence?.length && !input.sourceConflict?.trim()
    await tagAiOperation(tx,input,publicPackage)
    const row=await tx.execute(sql`INSERT INTO deferred_editor_ai(id,org_id,actor_id,request_hash,payload,state,next_at)
    VALUES(${randomUUID()},${input.organization},${actor.id},${hash},${JSON.stringify(input)}::jsonb,'waiting',coalesce(${retryAt??null}::timestamptz,now()+interval '1 minute'))
    ON CONFLICT(org_id,actor_id,request_hash) WHERE state IN ('waiting','running')
    DO UPDATE SET request_hash=excluded.request_hash RETURNING id`)
    return {deferred:true,id:row.rows[0].id}
  })
}

export function registerDeferredEditorAi(app,db,user,fail){
  const path='/api/organizations/:id/deferred-ai'
  async function scope(req){
    const actor=await user(req)
    const org=z.string().parse(req.params.id)
    const allowed=await db.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.org_id=${org} AND m.user_id=${actor.id} AND ${canEdit}`)
    if(!allowed.rowCount)fail(403,'Недостаточно прав для работы с ИИ')
    return sql`org_id=${org} AND actor_id=${actor.id}`
  }
  app.get(path,async req=>{
    const filter=await scope(req)
    const {action,before}=z.object({action:z.enum(['search','image-search']).optional(),before:z.uuid().optional()}).parse(req.query)
    return (await db.execute(sql`SELECT id,state,created_at,next_at,coalesce(payload->>'title',payload->>'query') AS title,payload->>'action' AS action,detail
      FROM deferred_editor_ai WHERE ${filter} AND (${action??null}::text IS NULL OR payload->>'action'=${action??null}) AND ${before?sql`(created_at,id)<(SELECT created_at,id FROM deferred_editor_ai WHERE ${filter} AND id=${before})`:sql`true`}
      ORDER BY created_at DESC,id DESC LIMIT 100`)).rows
  })
  app.get(path+'/:job',async req=>{
    const filter=await scope(req),id=z.uuid().parse(req.params.job)
    const row=(await db.execute(sql`SELECT state,
      CASE WHEN state='done' AND payload->>'action'='review' THEN
        result || jsonb_build_object('evidence',coalesce(payload->'evidence','[]'::jsonb)||coalesce(result->'selectedSources','[]'::jsonb))
      ELSE result END AS result FROM deferred_editor_ai WHERE ${filter} AND id=${id}`)).rows[0]
    if(!row)fail(404,'Задание недоступно')
    return row
  })
  app.post(path+'/:job/cancel',async req=>{
    const filter=await scope(req),id=z.uuid().parse(req.params.job)
    const updated=await db.execute(sql`UPDATE deferred_editor_ai SET state='cancelled',lease=NULL,result=NULL,updated_at=now() WHERE ${filter} AND id=${id} AND state IN ('waiting','paused','running')`)
    if(!updated.rowCount)fail(409,'Задание уже изменилось')
    return {cancelled:true}
  })
}

export async function runDeferredEditorAi(db,execute=runEditorialAi){
  const token=randomUUID()
  const job=(await db.execute(sql`WITH next AS (
    SELECT id FROM deferred_editor_ai WHERE NOT on_hold AND state IN ('waiting','running') AND next_at<=now() AND automation_for_channels('generation',org_id,payload->'channels')
      AND EXISTS(SELECT 1 FROM process_worker_control WHERE singleton AND NOT paused)
      AND EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)
    ORDER BY priority DESC,next_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE deferred_editor_ai j SET state='running',lease=${token},attempts=attempts+1,next_at=now()+interval '15 minutes',updated_at=now()
    FROM next WHERE j.id=next.id RETURNING j.*`)).rows[0]
  if(!job)return false
  const payload=job.data_class==='public'||!job.payload.allowExternal?job.payload:{...job.payload,allowExternal:false}
  let response
  const controller=new AbortController()
  let checking=false
  const watch=setInterval(async()=>{
    if(checking || controller.signal.aborted)return
    checking=true
    try{
      const current=await db.execute(sql`SELECT 1 FROM deferred_editor_ai WHERE id=${job.id} AND lease=${token} AND state='running'`)
      if(!current.rowCount)controller.abort()
    }catch{controller.abort()}finally{checking=false}
  },1000)
  watch.unref()
  const heartbeat=setInterval(()=>{
    db.execute(sql`UPDATE deferred_editor_ai SET next_at=now()+interval '15 minutes'
      WHERE id=${job.id} AND lease=${token} AND state='running'`).catch(()=>{})
  },60000)
  heartbeat.unref()
  try{
    const permitted=await db.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.org_id=${job.org_id} AND m.user_id=${job.actor_id} AND ${canEdit}`)
    if(!permitted.rowCount)response={status:403,error:'Доступ автора к операции отозван'}
    else if(job.attempts>6)response={status:409,error:'Достигнут предел повторов после прерывания обработки.'}
    else if(job.payload.action==='feed-topics' && !(await db.execute(sql`SELECT 1 FROM feed_candidates WHERE id=${job.payload.candidateId}
      AND org_id=${job.org_id} AND decision='pending' AND title=${job.payload.title} AND source_excerpt IS NOT DISTINCT FROM ${job.payload.body}`)).rowCount)
      response={status:409,error:'Исходная запись изменилась или уже обработана'}
    else if(['search','image-search'].includes(job.payload.action))response=await runSourceSearch(db,{id:job.actor_id},payload,{signal:controller.signal})
    else response=await execute(db,{id:job.actor_id},payload,{signal:controller.signal})
  }catch(error){response={status:error.statusCode??503,error:'Не удалось выполнить отложенное задание'}}
  finally{clearInterval(heartbeat);clearInterval(watch)}
  const retryable=[429,503].includes(response.status)||response.retryable
  const state=response.status===200?'done':retryable && job.attempts<6?'waiting':'failed'
  if(state==='failed' && retryable)response.error='После шести попыток задание остановлено. '+(response.error || 'Бесплатный маршрут недоступен.')
  const delay=Math.min(3600,60*2**Math.min(job.attempts,6))
  await db.execute(sql`UPDATE deferred_editor_ai SET state=${state},lease=NULL,next_at=coalesce(${response.retryAt??null}::timestamptz,now()+${delay}*interval '1 second'),updated_at=now(),
    result=${response.data?JSON.stringify(response.data):null}::jsonb,detail=${response.error??null}
    WHERE id=${job.id} AND lease=${token}`)
  return true
}

export async function registerDeferredAiWorker(boss,pool){
  const queue='deferred-editor-ai'
  await boss.createQueue(queue)
  const db=drizzle(pool)
  await boss.work(queue,()=>runDeferredEditorAi(db))
  await boss.schedule(queue,'* * * * *')
}
