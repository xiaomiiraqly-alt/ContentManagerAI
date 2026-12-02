import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {preparePhotoVariant,readPhotoSource} from './photo-variants.mjs'
import {renderPhotoVariant} from './render-photo-variant.mjs'

const queue='photo-export'
function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}

export async function processNextPhoto(db,root,render=renderPhotoVariant){
  const token=randomUUID()
  const job=(await db.execute(sql`WITH next_job AS (
    SELECT id FROM photo_export_jobs WHERE (NOT on_hold AND state='queued') OR (state='running' AND updated_at<now()-interval '5 minutes')
    ORDER BY priority DESC,updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE photo_export_jobs j SET state='running',run_token=${token},updated_at=clock_timestamp()
    FROM next_job WHERE j.id=next_job.id RETURNING j.id,j.asset_id,j.source_hash,j.settings,j.requested_by`)).rows[0]
  if(!job)return false
  try{
    await db.transaction(async tx=>{
      // Lock the asset before the job, matching the mutation routes. The job lock
      // keeps a concurrent recovery pass from reclaiming a live renderer.
      const {row,bytes}=await readPhotoSource(tx,job.asset_id,{id:job.requested_by},true,root,fail)
      const active=await tx.execute(sql`SELECT id FROM photo_export_jobs WHERE id=${job.id} AND run_token=${token} FOR UPDATE`)
      if(!active.rowCount)return
      if(row.sha256!==job.source_hash)fail(409,'Исходная фотография изменилась.')
      const variant=await preparePhotoVariant(tx,row,bytes,job.settings,render,fail)
      await tx.execute(sql`UPDATE photo_export_jobs SET state='ready',variant_id=${variant.id},run_token=NULL,
        updated_at=clock_timestamp() WHERE id=${job.id}`)
    })
  }catch(error){
    if(!error.statusCode)throw error
    await db.execute(sql`UPDATE photo_export_jobs SET state='failed',error=${error.message},run_token=NULL,
      updated_at=clock_timestamp() WHERE id=${job.id} AND run_token=${token}`)
  }
  return true
}

export async function registerPhotoWorker(boss,pool,root){
  const db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    for(let i=0;i<3;i++)if(!await processNextPhoto(db,root))break
  })
  await boss.schedule(queue,'* * * * *')
  await boss.send(queue,{},{singletonKey:'startup',singletonSeconds:60})
}
