import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {warmKnowledgeIndex} from './knowledge-semantic.mjs'

const eligible=sql`m.role IN ('editor','admin','approver') AND NOT u.disabled`
const open=sql`EXISTS(SELECT 1 FROM process_worker_control WHERE singleton AND NOT paused)
  AND EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)`

export async function enqueueKnowledgeIndex(db,actor,org){
  const id=typeof actor==='string'?actor:actor?.id
  if(!id)throw Object.assign(new Error('Требуется доступ редактора.'),{statusCode:403})
  const result=await db.execute(sql`INSERT INTO knowledge_index_jobs(org_id,actor_id)
    SELECT m.org_id,m.user_id FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND m.user_id=${id} AND ${eligible}
    ON CONFLICT(org_id,actor_id) DO UPDATE SET
      generation=knowledge_index_jobs.generation+1,
      state=CASE WHEN knowledge_index_jobs.state IN ('done','failed') THEN 'waiting' ELSE knowledge_index_jobs.state END,
      failures=CASE WHEN knowledge_index_jobs.state IN ('done','failed') THEN 0 ELSE knowledge_index_jobs.failures END,
      detail=CASE WHEN knowledge_index_jobs.state IN ('done','failed') THEN NULL ELSE knowledge_index_jobs.detail END,
      next_at=CASE WHEN knowledge_index_jobs.state IN ('done','failed') THEN now() ELSE knowledge_index_jobs.next_at END
    RETURNING state`)
  if(!result.rowCount)throw Object.assign(new Error('Нет доступа к индексации учреждения.'),{statusCode:403})
  return result.rows[0]
}

export async function runKnowledgeIndex(db,warm=warmKnowledgeIndex){
  const lease=randomUUID()
  const job=(await db.execute(sql`WITH candidate AS (
    SELECT org_id,actor_id FROM knowledge_index_jobs WHERE NOT on_hold AND state IN ('waiting','running') AND next_at<=now() AND ${open}
    ORDER BY priority DESC,next_at,org_id,actor_id LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE knowledge_index_jobs j SET state='running',lease=${lease},next_at=now()+interval '3 minutes' FROM candidate c
    WHERE j.org_id=c.org_id AND j.actor_id=c.actor_id RETURNING j.*`)).rows[0]
  if(!job)return false
  const mine=sql`org_id=${job.org_id} AND actor_id=${job.actor_id} AND state='running' AND lease=${lease}`
  let state='waiting',detail=null,retryAt=null,failures=0
  try{
    for(let i=0;i<4;i++){
      const renewed=await db.execute(sql`UPDATE knowledge_index_jobs SET next_at=now()+interval '3 minutes' WHERE ${mine} AND ${open} AND next_at>now()`)
      if(!renewed.rowCount)break
      const actor=await db.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.user_id=${job.actor_id} AND m.org_id=${job.org_id} AND ${eligible}`)
      if(!actor.rowCount)throw Object.assign(new Error('Доступ автора к индексации отозван.'),{statusCode:403})
      const pass=await warm(db,{actor:job.actor_id,org:job.org_id,lease})
      if(!pass.incomplete){state='done';break}
    }
  }catch(error){
    const code=error.statusCode??503
    detail=code===403?'Доступ автора к индексации отозван.':code===429?'Ожидание квоты локальной модели.':'Не удалось выполнить локальную индексацию.'
    state=[403,422].includes(code)?'failed':'waiting'
    failures=Math.min(12,job.failures+1)
    const time=Date.parse(error.retryAt)
    if(state==='waiting')retryAt=new Date(Number.isFinite(time)?time:Date.now()+Math.min(3600,30*2**failures)*1000).toISOString()
  }
  await db.execute(sql`UPDATE knowledge_index_jobs SET
    state=CASE WHEN ${state}::text='done' AND generation<>${job.generation} THEN 'waiting' ELSE ${state} END,
    lease=NULL,failures=${failures},detail=${detail},next_at=coalesce(${retryAt}::timestamptz,now()) WHERE ${mine}`)
  return true
}

export async function registerKnowledgeIndexWorker(boss,pool){
  const queue='knowledge-index'
  await boss.createQueue(queue)
  const db=drizzle(pool)
  await boss.work(queue,()=>runKnowledgeIndex(db))
  await boss.schedule(queue,'* * * * *')
}
