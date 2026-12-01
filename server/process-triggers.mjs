import {randomUUID} from 'node:crypto'
import {advanceProcess} from '../src/process-graph.js'

export async function scheduleProcessPass(pool){
  const client=await pool.connect()
  try{
    await client.query('BEGIN')
    const {rows}=await client.query(`SELECT d.*,m.id AS material_id,m.revision AS material_revision,m.planned_on::text AS day,m.content,m.title AS material_title
      FROM editorial_processes d JOIN materials m ON m.org_id=d.org_id
      JOIN memberships p ON p.org_id=d.org_id AND p.user_id=d.trigger_owner AND p.role='admin'
      JOIN users u ON u.id=p.user_id AND NOT u.disabled
      CROSS JOIN process_worker_control g WHERE g.singleton AND NOT g.paused AND d.blueprint->>'trigger'='calendar'
      AND m.planned_on=(now() AT TIME ZONE 'Europe/Moscow')::date AND m.content->>'status'='draft'
      AND automation_for_channels('planning',m.org_id,m.content->'platforms',d.id::text) AND automation_for_channels('generation',m.org_id,m.content->'platforms',d.id::text)
      AND NOT EXISTS(SELECT 1 FROM process_calendar_triggers t WHERE t.definition_id=d.id AND t.material_id=m.id AND t.day=m.planned_on)
      ORDER BY d.id,m.id LIMIT 30 FOR SHARE OF d,m,p,u`)
    for(const row of rows){
      const lock=await client.query('INSERT INTO process_calendar_triggers VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING day',[row.id,row.material_id,row.day])
      if(!lock.rowCount)continue
      const input=JSON.stringify({title:row.material_title,revision:row.material_revision,body:String(row.content.body||'').slice(0,16000),date:row.day,sources:(row.content.sources||[]).slice(0,8).map(s=>({url:String(s.url||'').slice(0,600),date:s.date})),imageAssetId:row.content.imageAssetId,intakeAssetIds:(row.content.intakeAssetIds||[]).slice(0,25)})
      const state=advanceProcess(row.blueprint,{},input)
      await client.query(`INSERT INTO editorial_process_runs(id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,source_material_id)
        VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9)`,[randomUUID(),row.org_id,row.id,row.revision,row.blueprint,input,state,row.trigger_owner,row.material_id])
    }
    await client.query('COMMIT')
  }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
}

export async function registerProcessTriggers(boss,pool){
  const queue='editorial-calendar-triggers'
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},()=>scheduleProcessPass(pool))
  await boss.schedule(queue,'*/5 * * * *')
}
