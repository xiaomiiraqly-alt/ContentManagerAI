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
import {registerArchiveReuse} from '../server/archive-reuse.mjs'

test('архивная тема создаёт один черновик на дату и сохраняет источник',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({
    databaseDir:await mkdtemp(join(tmpdir(),'archive-reuse-')),
    port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']
  })
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{
    await app.close()
    await closePool()
    await pg.stop()
  })
  for(const name of ['001','012','050']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actor=randomUUID(),source=randomUUID(),url='https://example.org/archive/season'
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'editor','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[actor])
  await pool.query("INSERT INTO publication_archive(id,channel_id,external_id,source_url,original_text,published_at,imported_by) VALUES($1,'parks-vk','a1',$2,'Исходный текст','2025-03-04 22:00Z',$3)",[source,url,actor])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerArchiveReuse(app,drizzle(pool),async()=>({id:actor}),fail)
  function reuse(org,date,title='Весенний маршрут'){
    return app.inject({method:'POST',url:'/api/organizations/'+org+'/archive/'+source+'/reuse',payload:{date,title}})
  }
  const denied=await reuse('ministry','2027-03-05')
  assert.ok([403,404].includes(denied.statusCode))
  const responses=await Promise.all([reuse('parks','2027-03-05'),reuse('parks','2027-03-05')])
  for(const response of responses)assert.ok([200,201].includes(response.statusCode),response.body)
  const [first,again]=responses.map(r=>r.json())
  assert.equal(first.id,again.id)
  assert.deepEqual([first.created,again.created].sort(),[false,true])
  const {rows:[draft]}=await pool.query('SELECT *,planned_on::text AS day FROM materials WHERE id=$1',[first.id])
  assert.equal(draft.archive_source_id,source)
  assert.equal(draft.org_id,'parks')
  assert.equal(draft.day,'2027-03-05')
  assert.equal(draft.content.status,'draft')
  assert.ok(draft.content.sources.some(s=>s.url===url && s.excerpt==='Исходный текст' && s.date==='2025-03-05'))
  await pool.query("UPDATE materials SET title='Ручная правка' WHERE id=$1",[first.id])
  const repeat=await reuse('parks','2027-03-05','Другое название')
  assert.deepEqual(repeat.json().id,first.id)
  assert.equal((await pool.query('SELECT title FROM materials WHERE id=$1',[first.id])).rows[0].title,'Ручная правка')
  const next=await reuse('parks','2028-03-05')
  assert.ok([200,201].includes(next.statusCode),next.body)
  assert.notEqual(next.json().id,first.id)
  assert.equal((await pool.query('SELECT count(*)::int AS total FROM materials')).rows[0].total,2)
})
