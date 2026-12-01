import {editorialMigration} from './editorial-migration-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {semanticSearch,warmKnowledgeIndex} from '../server/knowledge-semantic.mjs'
import {runKnowledgeIndex,enqueueKnowledgeIndex} from '../server/knowledge-index-worker.mjs'

const digest=text=>createHash('sha256').update(text).digest('hex')

test('семантический поиск постепенно индексирует главы, проверяет версию, файл и доступ, повторно использует кеш',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-semantic-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool)
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','064'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await pool.query(`
    CREATE TABLE restore_delivery_guard(singleton boolean primary key,recovery_id uuid);
    INSERT INTO restore_delivery_guard VALUES(true,null);
    CREATE TABLE assets(id uuid primary key,org_id text,state text,sha256 text,name text DEFAULT 'fixture.pdf');
  `)
  await pool.query(await readFile(new URL('../server/071.sql',import.meta.url),'utf8'))
  await pool.query(await readFile(new URL('../server/095.sql',import.meta.url),'utf8'))
  await editorialMigration(pool,['knowledge_documents','free_ai_providers','free_ai_reservations'])
  // The index handler claims work with the same controls introduced for all queues in 104.sql.
  await pool.query('ALTER TABLE knowledge_index_jobs ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1), ADD COLUMN on_hold boolean NOT NULL DEFAULT false')
  await pool.query("ALTER TABLE knowledge_index_jobs ADD COLUMN on_hold boolean DEFAULT false, ADD COLUMN priority smallint DEFAULT 0; CREATE TABLE process_worker_control(singleton boolean primary key,paused boolean); INSERT INTO process_worker_control VALUES(true,false)")
  const actor=randomUUID(),other=randomUUID(),provider=randomUUID()
  for(const [id,org] of [[actor,'parks'],[other,'ministry']]){
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,org,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,$2,'editor')",[id,org])
  }
  await pool.query(`INSERT INTO free_ai_providers(id,org_id,name,kind,base_url,local,enabled,request_limit,window_seconds,updated_by)
    VALUES($1,'parks','Локальная','ollama','http://127.0.0.1:8000/v1',true,true,10,3600,$2)`,[provider,actor])
  await pool.query("INSERT INTO free_ai_routes(provider_id,operation,model,priority) VALUES($1,'embeddings','multilingual-e5-small',1)",[provider])
  async function seed(org,state,hashMatches=true){
    const doc=randomUUID(),asset=randomUUID(),hash=digest(asset)
    await pool.query('INSERT INTO assets VALUES($1,$2,$3,$4)',[asset,org,state,hash])
    await pool.query('INSERT INTO knowledge_documents(id,org_id,title,revision,initial_asset_id) VALUES($1,$2,$3,2,$4)',[doc,org,'Справочник',asset])
    for(const revision of [1,2])
      await pool.query('INSERT INTO knowledge_versions(document_id,revision,asset_id,source_hash,page_count,indexed_by) VALUES($1,$2,$3,$4,20,$5)',[doc,revision,asset,hashMatches?hash:digest(doc),actor])
    return {doc,asset}
  }
  async function chunk(doc,rev,page,part,body){
    await pool.query('INSERT INTO knowledge_chunks(document_id,revision,page,part,body,body_hash) VALUES($1,$2,$3,$4,$5,$6)',[doc,rev,page,part,body,digest(body)])
  }
  const {doc,asset}=await seed('parks','clean')
  for(let n=1;n<=10;n++)await chunk(doc,2,n,1,'Текст страницы '+n)
  await chunk(doc,2,2,2,'Искомое понятие')
  await chunk(doc,1,1,1,'Недоступная старая версия')
  for(const [org,state,match] of [['ministry','clean',true],['parks','quarantine',true],['parks','clean',false]]){
    const hidden=await seed(org,state,match)
    await chunk(hidden.doc,2,1,1,'Недоступный документ')
  }
  const calls=[]
  async function transport(texts,route,{purpose}){
    assert.equal(route.local,true)
    assert.equal(route.operation,'embeddings')
    calls.push({texts,purpose})
    return {status:200,vectors:texts.map(text=>{
      const vector=Array(384).fill(0)
      vector[purpose==='query'||text==='Искомое понятие'?0:1]=1
      return vector
    })}
  }
  const ctx={actor,org:'parks',q:'Запрос'}
  const find=(patch={})=>semanticSearch(db,{...ctx,...patch},{transport})
  assert.equal((await find()).incomplete,true)
  const complete=await find()
  assert.equal(complete.incomplete,false)
  assert.equal(complete.rows.length,10)
  assert.deepEqual(complete.rows[0],{documentId:doc,title:'Справочник',revision:2,page:2,snippet:'Искомое понятие',assetId:asset,format:'pdf'})
  assert.deepEqual(calls.map(c=>[c.purpose,c.texts.length]),[['query',1],['passage',8],['passage',3]])
  assert.ok(calls.every(c=>c.texts.every(text=>!text.startsWith('Недоступн'))))
  await pool.query('UPDATE free_ai_providers SET request_limit=3 WHERE id=$1',[provider])
  assert.deepEqual(await find(),complete)
  await assert.rejects(find({q:'Новый вопрос'}),e=>e.statusCode===429&&Date.parse(e.retryAt)>Date.now())
  await assert.rejects(find({actor:other}),{statusCode:403})
  await pool.query("UPDATE assets SET state='rejected' WHERE id=$1",[asset])
  assert.deepEqual(await find(),{rows:[],incomplete:false})
  await pool.query("UPDATE assets SET state='clean' WHERE id=$1",[asset])
  await pool.query('UPDATE free_ai_providers SET request_limit=10 WHERE id=$1',[provider])
  let revoke=false
  const guardedDb={execute:db.execute.bind(db),async transaction(fn){
    const value=await db.transaction(fn)
    if(revoke){
      revoke=false
      await pool.query('UPDATE users SET disabled=true WHERE id=$1',[actor])
    }
    return value
  }}
  await assert.rejects(semanticSearch(guardedDb,{...ctx,q:'Отзыв перед выдачей'},{transport:async(...args)=>{
    const result=await transport(...args)
    revoke=true
    return result
  }}),{statusCode:403})
  await assert.rejects(find(),{statusCode:403})
  assert.equal(calls.length,4)

  for(const name of ['054','072'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await assert.rejects(enqueueKnowledgeIndex(db,actor,'parks'),{statusCode:403})
  await pool.query('UPDATE users SET disabled=false WHERE id=$1',[actor])
  await pool.query('UPDATE free_ai_providers SET request_limit=100 WHERE id=$1',[provider])
  const enqueue=()=>enqueueKnowledgeIndex(db,actor,'parks')
  const job=async()=>(await pool.query('SELECT * FROM knowledge_index_jobs')).rows[0]
  const background=(db,ctx)=>warmKnowledgeIndex(db,ctx,{transport})
  for(let n=1;n<=33;n++)await chunk(doc,2,1,100+n,'Новый фрагмент '+n)
  await Promise.all([enqueue(),enqueue()])
  await pool.query('UPDATE process_worker_control SET paused=true')
  assert.equal(await runKnowledgeIndex(db,background),false)
  await pool.query('UPDATE process_worker_control SET paused=false')
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=$1',[randomUUID()])
  assert.equal(await runKnowledgeIndex(db,background),false)
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=NULL')
  assert.equal(await runKnowledgeIndex(db,background),true)
  assert.equal((await job()).state,'waiting')
  assert.deepEqual(calls.slice(4).map(c=>[c.purpose,c.texts.length]),Array.from({length:4},()=>['passage',8]))
  assert.equal(await runKnowledgeIndex(db,background),true)
  assert.equal((await job()).state,'done')
  assert.deepEqual(calls.at(-1).texts.length,1)
  await enqueue()
  await runKnowledgeIndex(db,async()=>{
    await enqueue()
    return {incomplete:false}
  })
  assert.equal((await job()).state,'waiting')
  const retryAt=new Date(Date.now()+3600_000).toISOString()
  await runKnowledgeIndex(db,async()=>{throw Object.assign(Error(),{statusCode:429,retryAt})})
  await enqueue()
  assert.equal((await job()).next_at.toISOString(),retryAt)
  assert.equal(await runKnowledgeIndex(db,background),false)
  await pool.query("UPDATE knowledge_index_jobs SET next_at=now()-interval '1 minute'")
  await runKnowledgeIndex(db,async()=>{
    await pool.query("UPDATE knowledge_index_jobs SET next_at=now()-interval '1 minute'")
    await runKnowledgeIndex(db,async()=>({incomplete:false}))
    throw Object.assign(Error(),{statusCode:429,retryAt})
  })
  assert.equal((await job()).state,'done')
  await enqueue()
  await pool.query("UPDATE memberships SET role='viewer' WHERE user_id=$1",[actor])
  await runKnowledgeIndex(db,async()=>assert.fail('После отзыва прав модель вызывать нельзя'))
  assert.equal((await job()).state,'failed')
})
