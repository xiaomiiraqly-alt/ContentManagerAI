import {registerRetentionWorker} from './security-log.mjs'
import {registerRecognitionWorker} from './asset-recognition.mjs'
import {registerArchiveImportWorker} from './archive-imports.mjs'
import {registerKnowledgeIndexWorker} from './knowledge-index-worker.mjs'
import {registerDeferredAiWorker} from './deferred-editor-ai.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {processModelExecutor} from './editorial-ai.mjs'
import {registerJobRetention} from './job-commands.mjs'
import {registerProcessTriggers} from './process-triggers.mjs'
import {registerFeedPollWorker} from './feed-poll-worker.mjs'
import {registerAutonomousWorker} from './autonomous-plans.mjs'
import {registerProcessWorker} from './process-worker.mjs'
import {registerSyncWorker} from './placement-operations.mjs'
import {registerAudienceWorker} from './channel-observations.mjs'
import {registerMaxStatisticsWorker} from './max-statistics.mjs'
import {registerVkStatisticsWorker} from './vk-statistics.mjs'
import {registerDeliveryWorkers} from './text-delivery.mjs'
import {registerSeriesWorker} from './series-worker.mjs'
import {registerPhotoWorker} from './photo-export-worker.mjs'
import {registerImageWorker} from './media-acquisition.mjs'
import {registerVideoWorker} from './video-worker.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import {fileDigest} from './file-digest.mjs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { openQueue,quarantineQueue } from './queue.mjs'
import pg from 'pg'

async function scan(path) {
  try {
    await promisify(execFile)('clamscan',['--no-summary','--alert-exceeds-max=yes','--max-filesize=500M','--max-scansize=1024M',path],{timeout:600000})
    return 'clean'
  } catch(error) {
    if(error.code===1) return 'rejected'
    throw error
  }
}

export async function scanPass(pool,root,inspect=scan) {
  const {rows}=await pool.query("SELECT id FROM assets WHERE state='quarantine' AND sha256 IS NOT NULL ORDER BY id")
  let failures=0
  for(const {id} of rows) {
    const client=await pool.connect()
    try {
      await client.query('BEGIN')
      const record=await client.query("SELECT sha256 FROM assets WHERE id=$1 AND state='quarantine' FOR UPDATE SKIP LOCKED",[id])
      if(record.rowCount) {
        const path=resolve(root,id)
        const hash=await fileDigest(path)
        const state=hash===record.rows[0].sha256?await inspect(path):'rejected'
        if(!['clean','rejected'].includes(state)) throw new Error('Неизвестный ответ сканера')
        await client.query('UPDATE assets SET state=$1 WHERE id=$2',[state,id])
      }
      await client.query('COMMIT')
    } catch(error) {
      await client.query('ROLLBACK')
      failures++
      console.error('Проверка файла не завершена',id,error.code || error.name)
    } finally { client.release() }
  }
  if(failures) throw new Error('Остались непроверенные файлы: '+failures)
}

export async function registerScanWorker(boss,pool,root,inspect=scan) {
  return boss.work(quarantineQueue,{batchSize:1},()=>scanPass(pool,root,inspect))
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL})
  const boss=await openQueue(process.env.DATABASE_URL)
  await registerScanWorker(boss,pool,resolve(process.env.FILE_ROOT || './var/private'))
  await registerRetentionWorker(boss,pool)
  await registerJobRetention(boss,pool)
  await registerProcessTriggers(boss,pool)
  await registerFeedPollWorker(boss,pool)
  await registerAutonomousWorker(boss,pool)
  await registerDeferredAiWorker(boss,pool)
  await registerArchiveImportWorker(boss,pool)
  await registerKnowledgeIndexWorker(boss,pool)
  await registerProcessWorker(boss,pool,processModelExecutor(drizzle(pool)))
  await registerSeriesWorker(boss,pool)
  const configured=await registerDeliveryWorkers(boss,pool)
  await registerVkStatisticsWorker(boss,pool)
  await registerSyncWorker(boss,pool)
  await registerAudienceWorker(boss,pool)
  await registerMaxStatisticsWorker(boss,pool)
  await registerPhotoWorker(boss,pool,resolve(process.env.FILE_ROOT || './var/private'))
  await registerRecognitionWorker(boss,pool,resolve(process.env.FILE_ROOT || './var/private'))
  await registerImageWorker(boss,pool,resolve(process.env.FILE_ROOT || './var/private'))
  await registerVideoWorker(boss,pool,resolve(process.env.FILE_ROOT || './var/private'))
  await boss.schedule(quarantineQueue,'* * * * *')
  await boss.send(quarantineQueue,{}, {singletonKey:'startup',singletonSeconds:60})
  const workerId=randomUUID()
  let stopped=false,timer
  async function reportPresence(){
    const active=new Set(boss.getWipData().map(worker=>worker.name))
    const connections=configured.filter(c=>active.has(c.queue)).map(({channel,target})=>({channel,target}))
    try{
      await pool.query(`INSERT INTO delivery_worker_presence(worker_id,connections) VALUES($1,$2)
        ON CONFLICT(worker_id) DO UPDATE SET seen_at=now(),connections=excluded.connections`,[workerId,JSON.stringify(connections)])
      await pool.query("DELETE FROM delivery_worker_presence WHERE seen_at<now()-interval '10 minutes'")
    }catch(error){console.error('Не удалось обновить состояние доставки',error.code || error.name)}
    if(!stopped)timer=setTimeout(reportPresence,30000)
  }
  await reportPresence()
  let probe
  if(process.env.WORKER_HEALTH_PORT) {
    const required=new Set(boss.getWipData().map(worker=>worker.name))
    required.add(quarantineQueue)
    probe=createServer(async(req,res)=>{
      if(req.method!=='GET' || req.url!=='/health'){
        res.writeHead(404).end()
        return
      }
      try {
        const active=new Set(boss.getWipData().map(worker=>worker.name))
        const available=[...required].every(name=>active.has(name)) && Boolean(await boss.getQueue(quarantineQueue))
        res.writeHead(available?200:503).end()
      } catch {res.writeHead(503).end()}
    })
    probe.listen(Number(process.env.WORKER_HEALTH_PORT),'127.0.0.1')
    await once(probe,'listening')
  }
  async function stop() {
    if(stopped)return
    stopped=true;clearTimeout(timer)
    probe?.close()
    await boss.stop()
    await pool.query('DELETE FROM delivery_worker_presence WHERE worker_id=$1',[workerId]).catch(()=>{})
    await pool.end()
  }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}