import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {ZodError} from 'zod'
import {registerAssetRights} from '../server/asset-rights.mjs'

test('права на медиа по учреждениям, подтверждение и история конкурирующих правок',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-asset-rights-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  await pool.query(await readFile(new URL('../server/001.sql',import.meta.url),'utf8'))
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  const own=randomUUID(),foreign=randomUUID()
  for(const [id,org] of [[own,'parks'],[foreign,'ministry']]){
    await pool.query("INSERT INTO assets VALUES($1,$2,'Полевая съёмка.jpg',2048,'clean')",[id,org])
  }
  await pool.query(await readFile(new URL('../server/067.sql',import.meta.url),'utf8'))
  const actors={}
  for(const role of ['editor','approver','admin','viewer','outsider']){
    const id=randomUUID()
    actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,role==='outsider'?'ministry':'parks',role==='outsider'?'admin':role])
  }
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  app.setErrorHandler((error,req,reply)=>reply.code(error instanceof ZodError?422:error.statusCode??500).send({error:error.message}))
  registerAssetRights(app,db,async req=>({id:actors[req.headers.actor]}),fail)
  const call=(method,actor,id,payload)=>app.inject({method,headers:{actor},url:'/api/assets/'+id+'/rights',payload})
  const get=(actor='editor',id=own)=>call('GET',actor,id)
  const put=(payload,actor='editor',id=own)=>call('PUT',actor,id,payload)
  function success(result){assert.equal(result.statusCode,200,result.body);return result.json()}
  const empty={author:'',source:'',sourceDate:'',terms:'',verified:false}
  const known={author:'Ирина Зорина',source:'https://park.example/photo',sourceDate:'2024-02-29',terms:'Публикация с указанием автора',verified:true}
  assert.deepEqual(success(await get()),{...empty,revision:0,editable:true})
  assert.deepEqual(success(await get('viewer')),{...empty,revision:0,editable:false})
  assert.equal((await put({...known,revision:0},'viewer')).statusCode,403)
  for(const res of [await get('outsider'),await get('editor',foreign),await put({...known,revision:0},'outsider')]){
    assert.ok([403,404].includes(res.statusCode),res.body)
  }
  for(const key of ['author','source','terms']){
    assert.equal((await put({...known,[key]:' ',revision:0})).statusCode,422)
  }
  for(const sourceDate of ['2025-02-29','01.02.2024']){
    assert.equal((await put({...known,sourceDate,revision:0})).statusCode,422)
  }
  success(await put({...known,revision:0}))
  assert.deepEqual(success(await get('viewer')),{...known,revision:1,editable:false})
  const drafts=[{...known,author:'Автор второй съёмки'},{...known,terms:'Только для сайта'}]
  const writes=await Promise.all(drafts.map((payload,i)=>put({...payload,revision:1},i?'admin':'approver')))
  assert.deepEqual(writes.map(r=>r.statusCode).sort(),[200,409],JSON.stringify(writes.map(r=>r.body)))
  const winner=drafts[writes.findIndex(r=>r.statusCode===200)]
  assert.deepEqual(success(await get()),{...winner,revision:2,editable:true})
  const draft={...empty,source:'Архив редакции'}
  success(await put({...draft,revision:2},'admin'))
  assert.deepEqual(success(await get()),{...draft,revision:3,editable:true})
  const versions=(await pool.query('SELECT * FROM asset_rights_versions WHERE asset_id=$1 ORDER BY revision',[own])).rows
  assert.deepEqual(versions.map(row=>row.revision),[1,2,3])
  assert.equal(versions[0].author,known.author)
  assert.equal(versions[0].terms,known.terms)
  assert.equal(versions[0].verified,true)
  assert.equal(versions[1].author,winner.author)
  assert.deepEqual(success(await get('outsider',foreign)),{...empty,revision:0,editable:true})
})
