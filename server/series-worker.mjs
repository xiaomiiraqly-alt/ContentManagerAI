import {generateDueEcology} from './ecology-planning.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'
import {previewSeries,applySeries} from './series-planning.mjs'

export async function runSeriesPass(db) {
  const rules=await db.execute(sql`SELECT s.id,s.org_id,s.automation_owner,
    (now() AT TIME ZONE 'Europe/Moscow')::date::text AS first_day,
    ((now() AT TIME ZONE 'Europe/Moscow')::date+coalesce(s.horizon_days,0))::text AS last_day
    FROM weekly_series s JOIN memberships m ON m.org_id=s.org_id AND m.user_id=s.automation_owner
    JOIN users u ON u.id=m.user_id WHERE s.enabled AND m.role='admin' AND NOT u.disabled ORDER BY s.org_id,s.id`)
  let created=0,failures=0
  for(const rule of rules.rows) {
    try {
      const actor={id:rule.automation_owner}
      const offers=await previewSeries(db,actor,rule.org_id,rule.first_day,rule.last_day,rule.id)
      if(offers.length) created+=(await applySeries(db,actor,rule.org_id,offers,true)).created
    } catch(error) {
      failures++
      console.error('Ошибка фоновой серии',rule.id,error.statusCode || error.code || error.name)
    }
  }
  if(failures)throw new Error('Серии с ошибками: '+failures)
  return {created}
}

export async function registerSeriesWorker(boss,pool) {
  const queue='series-drafts',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},()=>runSeriesPass(db))
  await boss.createQueue('ecology-drafts')
  await boss.work('ecology-drafts',{batchSize:1},()=>generateDueEcology(db))
  await boss.schedule('ecology-drafts','*/10 * * * *')
  await boss.schedule(queue,'*/5 * * * *')
  await boss.send(queue,{},{singletonKey:'startup',singletonSeconds:60})
}
