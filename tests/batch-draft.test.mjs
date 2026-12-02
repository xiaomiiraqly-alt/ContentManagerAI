import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import Fastify from 'fastify'
import EmbeddedPostgres from 'embedded-postgres'
import {registerBatchDraft} from '../server/batch-draft.mjs'

test('результат шага сохраняется отдельным черновиком с идемпотентной связью',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'batch-draft-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'}),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','009','053','055','057'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const actor=randomUUID(),other=randomUUID(),source=randomUUID(),definition=randomUUID(),batch=randomUUID(),run=randomUUID()
  await pool.query("INSERT INTO users (id,login,hash) VALUES ($1,'editor','fixture'),($2,'viewer','fixture')",[actor,other])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor'),($2,'parks','reader')",[actor,other])
  const snapshot={id:source,title:'Исходный заголовок',body:'Оригинал',platforms:['vk','telegram'],status:'published',placed:['vk'],
    versions:{vk:'Устаревший текст'},date:'2025-03-01',sources:[{id:randomUUID(),url:'https://example.org/source',date:'2025-02-26',excerpt:'Цитата'}]}
  const result=' Новый текст\nпо данным источника. '
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks',$2,$3,$4)",[source,snapshot.title,snapshot.body,snapshot])
  await pool.query("INSERT INTO editorial_processes(id,org_id,blueprint) VALUES($1,'parks','{}')",[definition])
  await pool.query("INSERT INTO editorial_process_batches(id,org_id,name,definition_id,definition_revision,selection,created_by) VALUES($1,'parks','Пакет',$2,1,'{}',$3)",[batch,definition,actor])
  await pool.query("INSERT INTO editorial_process_runs(id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,batch_id,batch_position,source_material_id,source_revision,source_snapshot) VALUES($1,'parks',$2,1,'{}','','',$3,$4,$5,0,$6,1,$7)",[run,definition,{final:{status:'done',result}},actor,batch,source,snapshot])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerBatchDraft(app,drizzle(pool),async req=>({id:req.headers.actor}),fail)
  function request(expectedResult=result,identity=actor,selectedBatch=batch,org='parks'){
    return app.inject({method:'POST',url:'/api/organizations/'+org+'/process-batches/'+selectedBatch+'/runs/'+run+'/draft',headers:{actor:identity},payload:{step:'final',expectedResult}})
  }
  assert.equal((await request(result,other)).statusCode,403)
  assert.equal((await request(result,actor,batch,'ministry')).statusCode,403)
  assert.equal((await request(result,actor,randomUUID())).statusCode,404)
  assert.equal((await request(result.trim())).statusCode,409)
  assert.equal((await request('x'.repeat(30001))).statusCode,422)
  const responses=await Promise.all([request(),request()])
  for(const row of responses)assert.equal(row.statusCode,200,row.body)
  const [a,b]=responses.map(r=>r.json())
  assert.equal(a.id,b.id)
  assert.deepEqual([a.created,b.created].sort(),[false,true])
  const {rows:[draft]}=await pool.query('SELECT content,body,planned_on FROM materials WHERE id=$1',[a.id])
  assert.equal(draft.body,result)
  assert.equal(draft.planned_on,null)
  assert.equal(draft.content.title,snapshot.title)
  assert.equal(draft.content.status,'draft')
  assert.deepEqual(draft.content.placed,[])
  assert.deepEqual(draft.content.platforms,snapshot.platforms)
  assert.deepEqual(draft.content.sources,snapshot.sources)
  assert.equal(draft.content.versions,undefined)
  await pool.query("UPDATE materials SET body='Правка' WHERE id=$1",[a.id])
  assert.equal((await request()).json().created,false)
  assert.equal((await pool.query('SELECT body FROM materials WHERE id=$1',[a.id])).rows[0].body,'Правка')
  await pool.query('UPDATE editorial_process_batches SET cancelled=true WHERE id=$1',[batch])
  assert.equal((await request()).statusCode,409)
  await pool.query('UPDATE editorial_process_batches SET cancelled=false WHERE id=$1',[batch])
  await pool.query('DELETE FROM materials WHERE id=$1',[a.id])
  assert.equal((await request()).statusCode,410)
  assert.deepEqual((await pool.query('SELECT content FROM materials')).rows,[{content:snapshot}])
})
