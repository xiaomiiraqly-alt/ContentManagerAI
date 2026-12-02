import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile,writeFile,rm,access,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {verifiedStream} from '../server/file-digest.mjs'
import {expireUploads,registerAssetUploads} from '../server/asset-uploads.mjs'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')

test('оригинал возобновляется с подтверждённого смещения и становится доступен только в карантине',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const root=await mkdtemp(join(tmpdir(),'cm-upload-'))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(root,'db'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop();await rm(root,{recursive:true,force:true})})
  await pool.query(await readFile(new URL('../server/001.sql',import.meta.url),'utf8'))
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text,name text,bytes int,sha256 text,state text DEFAULT 'quarantine')")
  await pool.query(await readFile(new URL('../server/073.sql',import.meta.url),'utf8'))
  const owner=randomUUID(),other=randomUUID()
  for(const id of [owner,other])await pool.query("INSERT INTO users(id,login,hash) VALUES($1,$2,'test')",[id,id])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerAssetUploads(app,db,async req=>({id:req.headers.actor||owner}),async(_tx,_actor,org)=>{
    if(org!=='parks')fail(403,'Недостаточно прав')
  },fail,root)
  const base='/api/asset-uploads',bytes=Buffer.from('video bytes')
  const meta={org:'parks',name:'полевое видео.MOV',bytes:bytes.length,sha256:hash(bytes)}
  const start=(overrides={})=>app.inject({method:'POST',url:base,payload:{...meta,...overrides}})
  const ok=r=>{assert.equal(r.statusCode,200,r.body);return r.json()}
  assert.equal((await start({org:'ministry'})).statusCode,403)
  assert.equal((await start({bytes:501*1024**2})).statusCode,413)
  assert.equal((await start({name:'книга.pdf',bytes:26*1024**2})).statusCode,413)
  const {id}=ok(await start())
  const path=base+'/'+id
  const send=(offset,payload,digest=hash(payload))=>app.inject({method:'PUT',url:path+'/chunks?offset='+offset,
    headers:{'content-type':'application/octet-stream','x-chunk-sha256':digest},payload})
  const finish=()=>app.inject({method:'POST',url:path+'/complete',payload:{}})
  assert.equal((await app.inject({url:path,headers:{actor:other}})).statusCode,404)
  assert.equal((await finish()).statusCode,409)
  const first=bytes.subarray(0,4)
  assert.equal((await send(0,first,hash('wrong'))).statusCode,422)
  const races=await Promise.all([send(0,first),send(0,first)])
  assert.deepEqual(races.map(r=>r.statusCode).sort(),[200,409])
  const resumed=ok(await start())
  assert.equal(resumed.id,id)
  assert.equal(resumed.offset,4)
  await writeFile(join(root,id),'uncommitted',{flag:'a'})
  ok(await send(4,Buffer.alloc(bytes.length-4)))
  assert.equal((await finish()).statusCode,422)
  assert.equal(ok(await app.inject({url:path})).offset,0)
  assert.equal((await pool.query('SELECT id FROM assets')).rowCount,0)
  ok(await send(0,bytes))
  assert.deepEqual(ok(await finish()),{id,state:'quarantine'})
  await pool.query("UPDATE assets SET state='clean' WHERE id=$1",[id])
  assert.deepEqual(ok(await finish()),{id,state:'clean'})
  assert.equal(ok(await start()).state,'complete')
  assert.deepEqual(await readFile(join(root,id)),bytes)
  const expired=ok(await start({name:'другой.mov'})).id
  await writeFile(join(root,expired),first)
  await pool.query(`INSERT INTO asset_uploads(id,org_id,actor_id,name,bytes,sha256)
    SELECT gen_random_uuid(),'parks',$1,'резерв-' || n || '.mov',524288000,$2 FROM generate_series(1,4) n`,[owner,meta.sha256])
  assert.equal((await start({name:'превышение.mov',bytes:50*1024**2})).statusCode,507)
  await pool.query("UPDATE asset_uploads SET expires_at=now()-interval '1 minute'")
  await expireUploads(db,root)
  await assert.rejects(access(join(root,expired)),{code:'ENOENT'})
  assert.deepEqual(await readFile(join(root,id)),bytes)
  if(process.env.TEST_500M_UPLOAD==='1'){
    const chunk=Buffer.alloc(4*1024**2,0xa7), digest=hash(chunk)
    const whole=createHash('sha256')
    for(let i=0;i<125;i++)whole.update(chunk)
    const large={name:'field.mp4',bytes:500*1024**2,sha256:whole.digest('hex')}
    const upload=ok(await start(large))
    for(let i=0;i<125;i++){
      const offset=i*chunk.length
      if(i===62)assert.equal(ok(await start(large)).offset,offset)
      const ack=ok(await app.inject({method:'PUT',url:base+'/'+upload.id+'/chunks?offset='+offset,
        headers:{'content-type':'application/octet-stream','x-chunk-sha256':digest},payload:chunk}))
      assert.equal(ack.offset,offset+chunk.length)
    }
    ok(await app.inject({method:'POST',url:base+'/'+upload.id+'/complete',payload:{}}))
    assert.equal((await pool.query('SELECT bytes FROM assets WHERE id=$1',[upload.id])).rows[0].bytes,large.bytes)
  }

})

test('скачивание читает проверенный дескриптор при замене пути',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cm-download-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const path=join(root,'asset')
  await writeFile(path,'исходник')
  await assert.rejects(verifiedStream(path,hash('другой файл')),{statusCode:409})
  const stream=await verifiedStream(path,hash('исходник'))
  await writeFile(join(root,'other'),'другой файл')
  // Windows permits renaming an open file aside, but denies overwriting it in place.
  if(process.platform==='win32')await rename(path,join(root,'verified-original'))
  await rename(join(root,'other'),path)
  const chunks=[]
  for await(const chunk of stream)chunks.push(chunk)
  assert.equal(Buffer.concat(chunks).toString(),'исходник')
})
