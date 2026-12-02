import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerPhotoCredits} from '../server/photo-credits.mjs'

test('извлечение сведений из чистого оригинала сохраняет ручную карточку прав',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const directory=await mkdtemp(join(tmpdir(),'cm-photo-credits-'))
  const pg=new EmbeddedPostgres({databaseDir:join(directory,'db'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  const migrate=async version=>pool.query(await readFile(new URL('../server/'+version+'.sql',import.meta.url),'utf8'))
  await migrate('001')
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  for(const version of ['004','067','068'])await migrate(version)
  const actors={}
  for(const [role,org] of [['editor','parks'],['viewer','parks'],['outsider','ministry']]){
    const id=randomUUID()
    actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,org,role==='outsider'?'admin':role])
  }
  const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from('photo test fixture')])
  const hash=createHash('sha256').update(bytes).digest('hex')
  const root=join(directory,'files')
  await mkdir(root)
  const clean=randomUUID(),quarantine=randomUUID(),mismatch=randomUUID()
  for(const [id,state,sha] of [[clean,'clean',hash],[quarantine,'quarantine',hash],[mismatch,'clean','1'.repeat(64)]]){
    await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks','Поле.png',$2,$3,$4)",[id,bytes.length,state,sha])
    await writeFile(join(root,id),bytes)
  }
  await pool.query("INSERT INTO asset_rights_versions(asset_id,revision,author,source,terms,verified,updated_by) VALUES($1,1,'Редактор архива','Фотоархив','Подтверждённое разрешение',true,$2)",[clean,actors.editor])
  const initialRights=(await pool.query('SELECT * FROM asset_rights_versions')).rows
  const proposed={author:'Фотограф на съёмке',source:'Редакция',sourceDate:'2024-06-07',terms:'Подпись фотографа'}
  let calls=0,available=false
  const extract=async path=>{
    assert.equal(path,join(root,clean))
    calls++
    if(!available)throw Object.assign(new Error('Локальный инструмент недоступен'),{statusCode:503})
    return proposed
  }
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerPhotoCredits(app,db,async req=>({id:actors[req.headers.actor]}),fail,{root,extract})
  const read=(id=clean,actor='editor')=>app.inject({method:'POST',url:'/api/assets/'+id+'/photo-credits',headers:{actor},payload:{}})
  for(const res of [await read(clean,'outsider'),await read(clean,'viewer'),await read(quarantine),await read(mismatch)]){
    assert.ok([403,404,409,422].includes(res.statusCode),res.body)
  }
  assert.equal(calls,0)
  assert.equal((await read()).statusCode,503)
  assert.equal((await pool.query('SELECT * FROM asset_photo_credits')).rowCount,0)
  available=true
  const first=await read()
  assert.equal(first.statusCode,200,first.body)
  assert.deepEqual(first.json(),{...proposed,fromCache:false})
  const second=await read()
  assert.equal(second.statusCode,200,second.body)
  assert.deepEqual(second.json(),{...proposed,fromCache:true})
  assert.equal(calls,2)
  assert.equal((await pool.query('SELECT * FROM asset_photo_credits')).rowCount,1)
  await writeFile(join(root,clean),Buffer.alloc(bytes.length))
  assert.equal((await read()).statusCode,409)
  assert.equal(calls,2)
  assert.deepEqual((await pool.query('SELECT * FROM asset_rights_versions')).rows,initialRights)
})
