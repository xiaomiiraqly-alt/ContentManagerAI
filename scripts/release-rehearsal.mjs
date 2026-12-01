import {spawn} from 'node:child_process'
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {replicatePassport} from '../server/backup-replica.mjs'
import {dailyBackup} from '../server/daily-backup.mjs'

const project=fileURLToPath(new URL('../',import.meta.url)),crypt=join(project,'server','backup-archive.mjs')
const imagePattern=/^sha256:[a-f0-9]{64}$/
async function run(program,args,{env=process.env,input}={}){
  return new Promise((ok,fail)=>{
    const child=spawn(program,args,{cwd:project,env,stdio:[input?'pipe':'ignore','pipe','pipe']})
    let out='',diagnostic=''
    child.stdout.on('data',data=>{out=(out+data).slice(-200000)})
    child.stderr.on('data',data=>{diagnostic=(diagnostic+data).slice(-4000)})
    child.on('error',fail);child.on('close',code=>code===0?ok(out.trim()):fail(Error(program+' завершился с кодом '+code+' · '+diagnostic.trim())))
    if(input){const stream=createReadStream(input);stream.on('error',e=>{child.kill();fail(e)});child.stdin.on('error',()=>{});stream.pipe(child.stdin)}
  })
}
async function checksum(path){
  const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex')
}
function auth(data){
  const key=process.env.BACKUP_KEY_HEX
  if(!/^[a-f0-9]{64}$/i.test(key??''))throw Error('Требуется ключ резервной копии.')
  return createHmac('sha256',Buffer.from(key,'hex')).update('ContentManagerAI release v1\n'+JSON.stringify(data)).digest('hex')
}
export async function sealCheckpoint(archive,release,file){
  for(const name of ['api','worker','db'])if(!imagePattern.test(release[name]))throw Error('Требуется точный ID образа '+name)
  if(resolve(dirname(archive))!==resolve(dirname(file)))throw Error('Паспорт должен лежать рядом с архивом.')
  await run(process.execPath,[crypt,'verify',archive])
  const data={version:1,archive:basename(archive),sha256:await checksum(archive),release}
  await writeFile(file,JSON.stringify({data,signature:auth(data)},null,2),{flag:'wx',mode:0o600})
  return data
}
export async function verifyCheckpoint(file){
  const {data,signature}=JSON.parse(await readFile(file,'utf8'))
  if(!data || data.version!==1 || typeof signature!=='string' || !/^[a-f0-9]{64}$/.test(signature) || !timingSafeEqual(Buffer.from(signature),Buffer.from(auth(data))))throw Error('Подпись паспорта выпуска неверна.')
  if(basename(data.archive)!==data.archive || !Object.values(data.release).every(v=>imagePattern.test(v)))throw Error('Некорректный паспорт выпуска.')
  const archive=join(dirname(file),data.archive)
  if(await checksum(archive)!==data.sha256)throw Error('Контрольная сумма архива расходится с паспортом выпуска.')
  return {...data,path:archive}
}
async function sourceImages(){
  const release={}
  for(const service of ['db','api','worker']){
    const container=await run('docker',['compose','ps','-q',service])
    if(!/^[a-f0-9]{12,64}$/.test(container))throw Error('Служба источника недоступна: '+service)
    release[service]=await run('docker',['inspect','--format','{{.Image}}',container])
  }
  return release
}
async function docker(args,options){return run('docker',args,options)}
async function ledgerDigest(container){
  const read=query=>docker(['exec',container,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','editor','-d','editor','-c',query])
  const tables={
    materials:'id,org_id,title,body,revision,content',assets:'id,org_id,name,bytes,sha256',
    material_approvals:'material_id,revision,snapshot,approved_by,approved_at',
    channel_deliveries:'id,material_id,revision,channel_id,target,external_id,posted_at,message_ids',
    manual_placements:'material_id,revision,channel_id,confirmed_at,confirmed_by',
    placement_edits:'material_id,revision,channel_id,edition,body,confirmed_at',
    placement_operations:'id,material_id,revision,channel_id,kind,note,correction_id',
    delivery_api_responses:'ordinal,delivery_id,observed_at,method,http_status,receipt'
  }
  // The trusted table/column list is local code. Missing tables on a previous schema add no records.
  const statements=Object.entries(tables).map(([table,columns])=>`
    IF to_regclass('${table}') IS NOT NULL THEN
      EXECUTE $q$INSERT INTO release_check VALUES ('${table}',(SELECT encode(sha256(convert_to(string_agg(h,'' ORDER BY h),'UTF8')),'hex')
        FROM (SELECT encode(sha256(convert_to(jsonb_build_array(${columns})::text,'UTF8')),'hex') AS h FROM ${table}) records))$q$;
    END IF;`).join('\n')
  const rows=await read("BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL TIME ZONE 'UTC'; CREATE TEMP TABLE release_check(source text,h text); "+
    'DO $code$ BEGIN '+statements+" END $code$; SELECT source||'='||h FROM release_check WHERE h IS NOT NULL ORDER BY source; ROLLBACK")
  return createHash('sha256').update(rows.split('\n').filter(line=>/^[a-z_]+=[a-f0-9]{64}$/.test(line)).join('\n')).digest('hex')
}
export async function checkWorkerImage(image){
  if(!imagePattern.test(image) || await docker(['image','inspect','--format','{{.Id}}',image])!==image)throw Error('Не найден неизменный образ обработчика.')
  await docker(['run','--rm','--read-only','--network','none',image,'node','--input-type=module','-e',"await import('./server/scan-quarantine.mjs')"])
  return image
}
export async function rehearseRelease(file,candidate,candidateWorker){
  const trusted=await verifyCheckpoint(file)
  if(!imagePattern.test(candidate))throw Error('Укажите локальный неизменный ID нового образа.')
  for(const id of new Set([...Object.values(trusted.release),candidate])){
    if(await docker(['image','inspect','--format','{{.Id}}',id])!==id)throw Error('Локальный исходный или новый образ отсутствует.')
  }
  if(!process.env.RELEASE_DB_PASSWORD)throw Error('Требуется пароль базы из выбранной копии.')
  const work=await mkdtemp(join(process.env.BACKUP_WORK_DIR??tmpdir(),'cm-release-')),plain=join(work,'snapshot.tar')
  try{
    await run(process.execPath,[crypt,'decrypt',trusted.path,plain])
    const sourceWorker=await checkWorkerImage(trusted.release.worker)
    const worker=candidateWorker && candidateWorker!==sourceWorker?await checkWorkerImage(candidateWorker):sourceWorker
    const baseline=await isolatedRun(trusted.release, trusted.release.api,plain)
    const upgrade=await isolatedRun(trusted.release,candidate,plain)
    const rollback=await isolatedRun(trusted.release,trusted.release.api,plain)
    if(baseline.schemaVersion!==rollback.schemaVersion || upgrade.schemaVersion<baseline.schemaVersion)throw Error('Версия схемы не соответствует проверяемому направлению обновления или отката.')
    if(baseline.ledger!==upgrade.ledger || baseline.ledger!==rollback.ledger)throw Error('После миграции или отката расходятся исходные карточки, файлы или квитанции.')
    return {checkpoint:trusted.sha256,source:trusted.release.api,candidate,sourceWorker,worker,baseline,upgrade,rollback}
  }finally{await rm(work,{recursive:true,force:true})}
}
export async function activateIsolated(file,image,port,rollback=false){
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Укажите свободный локальный порт 1024–65535.')
  const checkpoint=await verifyCheckpoint(file)
  const selected=rollback?checkpoint.release.api:image
  if(!imagePattern.test(selected)||await docker(['image','inspect','--format','{{.Id}}',selected])!==selected)throw Error('Не найден проверенный образ выпуска.')
  if(!process.env.RELEASE_DB_PASSWORD)throw Error('Требуется пароль базы из выбранной копии.')
  const work=await mkdtemp(join(process.env.BACKUP_WORK_DIR??tmpdir(),'cm-switch-')),plain=join(work,'snapshot.tar')
  try{
    await run(process.execPath,[crypt,'decrypt',checkpoint.path,plain])
    const baseline=await isolatedRun(checkpoint.release,checkpoint.release.api,plain)
    return await isolatedRun(checkpoint.release,selected,plain,{port,expected:baseline.ledger})
  }finally{await rm(work,{recursive:true,force:true})}
}
async function isolatedRun(release,api,plain,keep){
  const name='cm-release-'+randomUUID(),net=name+'-net',pg=name+'-pg',media=name+'-media',db=name+'-db',app=name+'-api'
  let preserved=false
  const owned=[]
  async function create(type,args,id,options){
    await docker([type,'create',...args],options);owned.unshift([type,'rm',...(type==='container'?['-f']:[]),id])
  }
  const env={...process.env,DATABASE_URL:'postgres://editor:'+encodeURIComponent(process.env.RELEASE_DB_PASSWORD)+'@db:5432/editor'}
  env.RESTORED_DATABASE_URL=env.DATABASE_URL
  const appEnv=['-e','DATABASE_URL','-e','RESTORED_DATABASE_URL','-e','RESTORED_FILE_ROOT=/app/var/private','-e','FILE_ROOT=/app/var/private']
  const isolated=['--network',net,...appEnv,'--mount','type=volume,source='+media+',target=/app/var/private']
  const pgMount='type=volume,source='+pg+',target=/var/lib/postgresql/19/docker'
  try{
    await create('network',['--internal',net],net)
    await create('volume',[pg],pg);await create('volume',[media],media)
    await docker(['run','--rm','-i','--network','none','--mount','type=volume,source='+pg+',target=/snapshot/pg','--mount','type=volume,source='+media+',target=/snapshot/files',
      '--entrypoint','tar',release.db,'-xf','-','-C','/snapshot','pg','files'],{input:plain})
    await create('container',['--name',db,'--network',net,'--network-alias','db','--mount',pgMount,'-e','PGDATA=/var/lib/postgresql/19/docker',release.db],db)
    await docker(['start',db])
    await until(()=>docker(['exec',db,'pg_isready','-U','editor','-d','editor']))
    const cli=(image,args)=>docker(['run','--rm',...isolated,image,'node',...args],{env})
    await cli(release.api,['server/prepare-restored-db.mjs','prepare'])
    await create('container',['--name',app,...(keep?['--publish','127.0.0.1:'+keep.port+':3000']:[]),...isolated,api],app,{env})
    // Environment is copied by docker from this process; never place database credentials in argv.
    await docker(['start',app])
    await until(()=>docker(['exec',app,'node','-e',"fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1))"]))
    const files=await cli(api,['server/verify-restored-files.mjs'])
    const status=JSON.parse(await cli(api,['server/prepare-restored-db.mjs','status']))
    if(!status.recoveryId || !status.paused)throw Error('Восстановленная копия не заблокирована.')
    const schemaVersion=Number(await docker(['exec',db,'psql','-XAt','-U','editor','-d','editor','-c','SELECT max(version) FROM schema_versions']))
    const ledger=await ledgerDigest(db)
    if(keep && keep.expected!==ledger)throw Error('После переключения изменился согласованный комплект карточек, файлов или квитанций.')
    preserved=Boolean(keep)
    return {image:api,files,ledger,schemaVersion,recoveryId:status.recoveryId,...(keep?{db,api:app,network:net,volumes:[pg,media],url:'http://127.0.0.1:'+keep.port}: {})}
  }finally{if(!preserved)for(const args of owned)await docker(args)}
}
async function until(check){
  let error
  for(let i=0;i<60;i++){try{return await check()}catch(e){error=e;await new Promise(r=>setTimeout(r,500))}}
  throw error
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [cmd,arg,candidate,port]=process.argv.slice(2)
  if(cmd==='checkpoint'){
    const dir=process.env.BACKUP_DIR,release=await sourceImages(),name=await dailyBackup(dir)
    const after=await sourceImages()
    if(JSON.stringify(release)!==JSON.stringify(after))throw Error('Во время создания копии изменились образы исходных служб.')
    const archive=join(dir,name),file=archive+'.release.json';await sealCheckpoint(archive,release,file)
    if(process.env.BACKUP_REPLICA_DIR)await replicatePassport(dir,basename(file),process.env.BACKUP_REPLICA_DIR,verifyCheckpoint)
    console.log(file)
  }else if(cmd==='verify')console.log(JSON.stringify(await verifyCheckpoint(resolve(arg)),null,2))
  else if(cmd==='rehearse')console.log(JSON.stringify(await rehearseRelease(resolve(arg),candidate,port),null,2))
  else if(cmd==='upgrade-isolated')console.log(JSON.stringify(await activateIsolated(resolve(arg),candidate,Number(port)),null,2))
  else if(cmd==='rollback-isolated')console.log(JSON.stringify(await activateIsolated(resolve(arg),null,Number(candidate),true),null,2))
  else throw Error('Команды: checkpoint, verify <паспорт>, rehearse <паспорт> <sha256-ID нового образа>.')
}
