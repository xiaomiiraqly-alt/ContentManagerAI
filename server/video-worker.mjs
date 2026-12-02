import {fileDigest} from './file-digest.mjs'
import {resolve} from 'node:path'
import {withMediaInput} from './media-input.mjs'
import {renderStudio} from './video-studio.mjs'

export const videoQueue='video-export'

export async function processNextVideo(pool,root,render=renderStudio) {
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const {rows:[job]}=await client.query(
      "SELECT e.id,e.kind,e.options,e.actor_id,a.org_id,e.asset_id,e.start_ms,e.end_ms,a.sha256,a.state FROM video_exports e JOIN assets a ON a.id=e.asset_id WHERE NOT e.on_hold AND e.state='queued' ORDER BY e.priority DESC,e.created_at,e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED FOR SHARE OF a")
    if(job) {
      let output=null,error=null
      try {
        if(job.state!=='clean') throw new Error('Оригинал недоступен для обработки')
        const rights=await client.query("SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.id=$1 AND NOT u.disabled AND m.org_id=$2 AND m.role IN ('admin','editor','approver') FOR SHARE OF u,m",[job.actor_id,job.org_id])
        if(!rights.rowCount)throw Error('Полномочия инициатора недоступны. Редактор может повторить экспорт.')
        async function resolveAsset(id,kind){
          const asset=(await client.query("SELECT sha256,name,bytes FROM assets WHERE id=$1 AND org_id=$2 AND state='clean' FOR SHARE",[id,job.org_id])).rows[0]
          if(!asset || (kind==='logo' && (!/\.png$/i.test(asset.name)||asset.bytes>4*1024*1024)) || (kind==='voice' && !/\.wav$/i.test(asset.name)))throw Error('Дополнительный исходник недоступен или имеет неверный формат.')
          const location=resolve(root,id)
          if(await fileDigest(location)!==asset.sha256)throw Error('Контрольная сумма исходника изменилась.')
          return location
        }
        const path=resolve(root,job.asset_id)
        output=await withMediaInput(path,async inputPath=>{
          if(await fileDigest(inputPath)!==job.sha256) throw new Error('Контрольная сумма оригинала не совпадает')
          return render(inputPath,{kind:job.kind,start:Number(job.start_ms)/1000,end:Number(job.end_ms)/1000},job.options??{},resolveAsset)
        })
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
