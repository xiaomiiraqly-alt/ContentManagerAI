import {readdir, stat, statfs} from 'node:fs/promises'
import {loadavg, freemem, totalmem, availableParallelism} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Client} from 'pg'

async function mediaSpace(root) {
  const fs=await statfs(root,{bigint:true})
  return {capacityBytes:String(fs.blocks*fs.bsize),availableBytes:String(fs.bavail*fs.bsize)}
}

async function lastBackup(directory) {
  if(!directory)return {status:'directory_not_configured'}
  const entries=await readdir(directory,{withFileTypes:true})
  const archives=entries.filter(entry=>entry.isFile() && /^contentmanager-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.enc$/.test(entry.name))
    .map(entry=>entry.name).sort()
  if(!archives.length)return {status:'missing'}
  const filename=archives.at(-1)
  const iso=filename.slice('contentmanager-'.length,-4).replace(/T(\d\d)-(\d\d)-(\d\d)/,'T$1:$2:$3')
  const ageSeconds=Math.floor((Date.now()-Date.parse(iso))/1000)
  const file=await stat(join(directory,filename))
  const valid=Number.isFinite(ageSeconds) && ageSeconds>=0 && file.size>0
  return {status:valid?(ageSeconds<=86400?'current':'older_than_24h'):'invalid',
    filename,snapshotStartedAt:iso,ageSeconds,sizeBytes:file.size}
}

async function databaseStatus(url) {
  if(!url)return {status:'database_not_configured'}
  const client=new Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:10000})
  try{
    await client.connect()
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const {rows:[db]}=await client.query("SELECT current_setting('server_version') AS version, to_regclass('pgboss.queue') IS NOT NULL AS queues")
    const {rows:[workers]}=await client.query("SELECT count(*) FILTER (WHERE seen_at>=now()-interval '90 seconds')::int AS active,max(seen_at) AS \"lastSeenAt\" FROM delivery_worker_presence")
    const queues=db.queues?(await client.query('SELECT name,queued_count AS queued,active_count AS active,failed_count AS failed FROM pgboss.queue ORDER BY name')).rows:null
    const {rows:delivery}=await client.query(`SELECT c.platform,d.state,count(*)::int AS count
      FROM channel_deliveries d JOIN channels c ON c.id=d.channel_id
      WHERE d.state IN ('unknown','failed') GROUP BY c.platform,d.state ORDER BY c.platform,d.state`)
    const {rows:[aiToday]}=await client.query(`SELECT count(*)::int AS requests,
      count(*) FILTER(WHERE response_status>=400)::int AS errors,
      count(*) FILTER(WHERE tokens IS NULL)::int AS "unknownUsage",sum(tokens) AS "reportedTokens"
      FROM ai_operations WHERE started_at >= (date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow')`)
    const {rows:assets}=await client.query('SELECT state,count(*)::int AS count FROM assets GROUP BY state ORDER BY state')
    await client.query('COMMIT')
    return {status:'ok',version:db.version,workers,queues,delivery,aiToday,assets}
  }finally{await client.end()}
}

async function collect(check){
  try{return await check()}catch(error){return {status:'unavailable',code:error.code || error.name}}
}

export async function operationsStatus(env=process.env){
  const [media,backup,database]=await Promise.all([
    collect(()=>mediaSpace(resolve(env.FILE_ROOT || './var/private'))),
    collect(()=>lastBackup(env.BACKUP_DIR)),
    collect(()=>databaseStatus(env.DATABASE_URL))
  ])
  return {observedAt:new Date().toISOString(),system:{loadAverage:loadavg(),availableProcessors:availableParallelism(),
    totalMemoryBytes:totalmem(),freeMemoryBytes:freemem()},media,backup,database}
}

if(process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const report=await operationsStatus()
  console.log(JSON.stringify(report,null,2))
  if(report.database.status!=='ok' || !report.database.workers?.active || !report.database.queues ||
      report.media.status==='unavailable' || report.backup.status!=='current') process.exitCode=1
}
