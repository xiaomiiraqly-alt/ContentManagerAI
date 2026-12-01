import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {withMediaInput} from './media-input.mjs'
import {exportVideo} from './video-export.mjs'

export const videoQueue='video-export'

export async function processNextVideo(pool,root,render=exportVideo) {
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const {rows:[job]}=await client.query(
      "SELECT e.id,e.kind,e.asset_id,e.start_ms,e.end_ms,a.sha256,a.state FROM video_exports e JOIN assets a ON a.id=e.asset_id WHERE e.state='queued' ORDER BY e.created_at,e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED FOR SHARE OF a")
    if(job) {
      let output=null,error=null
      try {
        if(job.state!=='clean') throw new Error('Оригинал недоступен для обработки')
        const path=resolve(root,job.asset_id)
        const bytes=await readFile(path)
        if(createHash('sha256').update(bytes).digest('hex')!==job.sha256) throw new Error('Контрольная сумма оригинала не совпадает')
        output=await withMediaInput(bytes, inputPath => render(inputPath,{kind:job.kind,start:Number(job.start_ms)/1000,end:Number(job.end_ms)/1000}))
      } catch(cause) {
        error=cause.code ? 'Не удалось прочитать оригинал.' : cause.message
      }
      await client.query('UPDATE video_exports SET state=$2,error=$3,result=$4 WHERE id=$1',
        [job.id,error?'failed':'ready',error,output])
    }
    await client.query('COMMIT')
    return Boolean(job)
  } catch(error) {
    await client.query('ROLLBACK')
    throw error
  } finally {client.release()}
}

export async function registerVideoWorker(boss,pool,root) {
  await boss.createQueue(videoQueue)
  await boss.work(videoQueue,{batchSize:1},async()=>{
    // Limit each pass so graceful shutdown does not wait for the full backlog.
    for(let i=0;i<2;i++) if(!await processNextVideo(pool,root)) break
  })
  await boss.schedule(videoQueue,'* * * * *')
  await boss.send(videoQueue,{},{singletonKey:'startup',singletonSeconds:60})
}
