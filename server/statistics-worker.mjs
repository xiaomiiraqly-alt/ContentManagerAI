import {channelConnections} from './channel-connections.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'


export const count=value=>Number.isSafeInteger(value) && value>=0?value:null

export async function collectStatistics(db,config,adapter,request=fetch){
  return db.transaction(async tx=>{
    const locked=await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtext('placement-statistics'),hashtext(${config.channel})) AS ok`)
    if(!locked.rows[0].ok)return
    const channel=(await tx.execute(sql`SELECT id FROM channels WHERE id=${config.channel} AND network=${adapter.platform}
      AND external_id=${config.target} FOR SHARE`)).rows[0]
    if(!channel)return
    const candidates=(await tx.execute(sql`SELECT d.material_id,d.revision,d.external_id
      FROM channel_deliveries d JOIN materials m ON m.id=d.material_id
      JOIN channels c ON c.id=d.channel_id AND c.org_id=m.org_id
      LEFT JOIN placement_stat_polls p ON p.material_id=d.material_id AND p.revision=d.revision AND p.channel_id=d.channel_id
      WHERE d.channel_id=${config.channel} AND d.target=${config.target} AND d.state='sent'
        AND d.external_id ~ ${adapter.pattern(config.target)}
        AND (p.checked_at IS NULL OR p.checked_at < now()-CASE WHEN p.available THEN interval '1 hour' ELSE interval '15 minutes' END)
      ORDER BY p.checked_at NULLS FIRST,d.posted_at DESC,d.id LIMIT 50`)).rows
    if(!candidates.length)return
    const refs=[...new Set(candidates.map(row=>row.external_id))]
    let results=new Map()
    if(config.authorized && !config.authorized())return
    try{results=await adapter.read(config,refs,request)}catch{}
    const at=new Date().toISOString()
    for(const row of candidates){
      const metrics=results.get(row.external_id)
      if(metrics){
        await tx.execute(sql`INSERT INTO placement_statistics(material_id,revision,channel_id,observed_at,source,origin,metrics)
          VALUES(${row.material_id},${row.revision},${config.channel},${at},${adapter.source},'api',${JSON.stringify(metrics)}::jsonb) ON CONFLICT DO NOTHING`)
      }
      await tx.execute(sql`INSERT INTO placement_stat_polls(material_id,revision,channel_id,checked_at,available)
        VALUES(${row.material_id},${row.revision},${config.channel},${at},${Boolean(metrics)})
        ON CONFLICT(material_id,revision,channel_id) DO UPDATE SET checked_at=excluded.checked_at,available=excluded.available`)
    }
  })
}

export async function registerStatisticsWorker(boss,pool,adapter,env,request){
  // Read active channel credentials on each scheduled collection.
  const queue=adapter.platform+'-placement-statistics',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{for(const cfg of await channelConnections(pool,adapter.platform,env,'statistics'))await collectStatistics(db,cfg,adapter,request)})
  await boss.schedule(queue,'*/5 * * * *')
}
