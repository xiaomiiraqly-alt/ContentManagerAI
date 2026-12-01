import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'
import {parseFeed,storeFeedItems} from './feed-monitor.mjs'
import {readPublicFeed} from './read-public-feed.mjs'

const eligible=sql`automation_allowed('monitoring',s.org_id) AND s.enabled AND s.poll_minutes>0 AND s.url LIKE 'https://%'
  AND EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=s.org_id AND m.user_id=s.poll_actor AND m.role IN ('editor','admin','approver') AND NOT u.disabled)`

export async function pollFeeds(db,read=readPublicFeed,limit=8){
  for(let n=0;n<limit;n++){
    const source=(await db.execute(sql`WITH due AS (
      SELECT s.id FROM feed_sources s WHERE ${eligible} AND s.next_poll_at<=now()
      ORDER BY s.next_poll_at,s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED)
      UPDATE feed_sources s SET next_poll_at=now()+s.poll_minutes*interval '1 minute'
      FROM due WHERE s.id=due.id RETURNING s.*`)).rows[0]
    if(!source)break
    let parsed
    try{parsed=parseFeed(await read(source.url),source.url)}catch{/* Record failure without exposing upstream details. */}
    await db.transaction(async tx=>{
      const active=await tx.execute(sql`SELECT s.id FROM feed_sources s WHERE s.id=${source.id} AND s.revision=${source.revision}
        AND ${eligible} FOR UPDATE OF s`)
      if(!active.rowCount)return
      const result=parsed?await storeFeedItems(tx,source.org_id,source.poll_actor,source.url,parsed):null
      const message=result?'Добавлено '+result.added+', повторов '+result.duplicates:'Не удалось получить или прочитать ленту'
      await tx.execute(sql`UPDATE feed_sources SET poll_checked_at=now(),poll_result=${message} WHERE id=${source.id}`)
    })
  }
}
export async function registerFeedPollWorker(boss,pool){
  const queue='editorial-feed-poll',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},()=>pollFeeds(db))
  await boss.schedule(queue,'* * * * *')
}
