import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,open,readFile,rm,writeFile} from 'node:fs/promises'
import {randomBytes,randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sealCheckpoint,verifyCheckpoint,rehearseRelease} from '../scripts/release-rehearsal.mjs'
const exec=promisify(execFile),id='sha256:'+'1'.repeat(64)
test('release passport authenticates both the stored archive and original immutable images',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cm-passport-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const old=process.env.BACKUP_KEY_HEX;process.env.BACKUP_KEY_HEX=randomBytes(32).toString('hex')
  t.after(()=>{if(old===undefined)delete process.env.BACKUP_KEY_HEX;else process.env.BACKUP_KEY_HEX=old})
  const archive=join(dir,'copy.enc'),file=archive+'.release.json'
  await writeFile(join(dir,'plain'),'snapshot');await exec(process.execPath,['server/backup-archive.mjs','encrypt',join(dir,'plain'),archive])
  await sealCheckpoint(archive,{api:id,worker:id,db:id},file)
  assert.equal((await verifyCheckpoint(file)).release.api,id)
  const valid=await readFile(file,'utf8'),tampered=JSON.parse(valid);tampered.data.release.api='sha256:'+'2'.repeat(64)
  await writeFile(file,JSON.stringify(tampered));await assert.rejects(verifyCheckpoint(file),/Подпись/)
  await writeFile(file,valid);await writeFile(archive,'damaged');await assert.rejects(verifyCheckpoint(file),/сумма/)
})
test('restores a full fixture, migrates it in isolation and returns to the previous image and receipts',
  {skip:!process.env.CM_RELEASE_FIXTURE_API},async t=>{
  const release={api:process.env.CM_RELEASE_FIXTURE_API,worker:process.env.CM_RELEASE_FIXTURE_WORKER,db:process.env.CM_RELEASE_FIXTURE_DB}
  const candidate=process.env.CM_RELEASE_FIXTURE_CANDIDATE
  assert.ok([...Object.values(release),candidate].every(i=>/^sha256:[a-f0-9]{64}$/.test(i)))
  const name='cm-fixture-'+randomUUID(),net=name+'-net',db=name+'-db',api=name+'-api',pg=name+'-pg',files=name+'-media'
  const dir=await mkdtemp(join(tmpdir(),'cm-full-release-')),plain=join(dir,'snapshot.tar'),archive=join(dir,'fixture.enc'),manifest=archive+'.release.json'
  const env={...process.env,POSTGRES_PASSWORD:randomUUID()}
  env.DATABASE_URL='postgres://editor:'+env.POSTGRES_PASSWORD+'@db:5432/editor'
  const docker=async(...args)=>(await exec('docker',args,{env})).stdout.trim()
  const owned=[]
  async function create(type,args,id){await docker(type,'create',...args);owned.unshift([type,'rm',...(type==='container'?['-f']:[]),id])}
  t.after(async()=>{for(const args of owned)await docker(...args);await rm(dir,{recursive:true,force:true})})
  async function wait(fn){let error;for(let i=0;i<80;i++){try{return await fn()}catch(e){error=e;await new Promise(r=>setTimeout(r,500))}}throw error}
  await create('network',['--internal',net],net)
  await create('volume',[pg],pg);await create('volume',[files],files)
  await create('container',['--name',db,'--network',net,'--network-alias','db','-e','PGDATA=/var/lib/postgresql/19/docker','-e','POSTGRES_DB=editor','-e','POSTGRES_USER=editor','-e','POSTGRES_PASSWORD','-v',pg+':/var/lib/postgresql/19/docker',release.db],db)
  await docker('start',db);await wait(()=>docker('exec',db,'pg_isready','-U','editor','-d','editor'))
  await create('container',['--name',api,'--network',net,'-e','DATABASE_URL','-v',files+':/app/var/private',release.api],api)
  await docker('start',api)
  await wait(()=>docker('exec',api,'node','-e',"fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1))"))
  const actor=randomUUID(),post=randomUUID(),asset=randomUUID()
  await docker('exec',api,'node','-e',"require('fs').writeFileSync('/app/var/private/"+asset+"','file')")
  await docker('exec',db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','editor','-d','editor','-c',`INSERT INTO users(id,login,hash) VALUES('${actor}','fixture','no-login');
    INSERT INTO assets(id,org_id,name,bytes,sha256) VALUES('${asset}','parks','sample.txt',4,encode(sha256('file'::bytea),'hex'));
    INSERT INTO materials(id,org_id,title,content) VALUES('${post}','parks','Материал','{"status":"published","platforms":["vk"]}');
    INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES('${post}',1,'{"title":"Материал"}','${actor}');
    INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,target,state,external_id,posted_at)
      VALUES(gen_random_uuid(),'${post}',1,'parks-vk','${actor}','-99','sent','-99_1',now());`)
  await docker('stop','-t','30',api);await docker('stop','-t','30',db)
  const fd=await open(plain,'wx',0o600)
  try{await new Promise((ok,fail)=>{
    const child=spawn('docker',['run','--rm','--network','none','--entrypoint','tar','-v',pg+':/snapshot/pg:ro','-v',files+':/snapshot/files:ro',release.db,'-cf','-','-C','/snapshot','pg','files'],
      {env,stdio:['ignore',fd.fd,'inherit']});child.on('error',fail);child.on('close',code=>code===0?ok():fail(Error('snapshot failed')))
  })}finally{await fd.close()}
  process.env.BACKUP_KEY_HEX=randomBytes(32).toString('hex');process.env.RELEASE_DB_PASSWORD=env.POSTGRES_PASSWORD
  try{
    await exec(process.execPath,['server/backup-archive.mjs','encrypt',plain,archive]);await sealCheckpoint(archive,release,manifest)
    const result=await rehearseRelease(manifest,candidate);assert.equal(result.rollback.image,release.api)
    assert.equal(result.upgrade.image,candidate);assert.equal(result.upgrade.ledger,result.baseline.ledger)
    assert.ok(result.upgrade.schemaVersion>=result.baseline.schemaVersion);assert.equal(result.baseline.schemaVersion,result.rollback.schemaVersion);
    assert.match(result.rollback.files,/1/);assert.notEqual(result.baseline.recoveryId,result.rollback.recoveryId)
  }finally{delete process.env.BACKUP_KEY_HEX;delete process.env.RELEASE_DB_PASSWORD}
})
