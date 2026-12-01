import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import EmbeddedPostgres from 'embedded-postgres'
import {registerTransferRules,offerApproved} from '../server/transfer-rules.mjs'

test('правило передаёт только новые согласованные материалы выбранной рубрики',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'transfer-rules-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','002','020','054','058','060'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const actor=randomUUID(),other=randomUUID()
  await pool.query("INSERT INTO users (id,login,hash) VALUES ($1,'admin','fixture'),($2,'other','fixture')",[actor,other])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin'),($2,'ministry','admin')",[actor,other])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerTransferRules(app,db,async req=>({id:req.headers.actor}),fail)
  const base='/api/organizations/parks/transfer-rules'
  function req(method,url,payload,identity=actor){return app.inject({method,url,payload,headers:{actor:identity}})}
  const spec={revision:0,enabled:true,mode:'adapt',intervalMinutes:40,instructions:'Сверить сезон',allowedRubrics:['Новости'],platforms:['vk']}
  assert.equal((await req('PUT',base+'/ministry',spec,other)).statusCode,403)
  const created=await req('PUT',base+'/ministry',spec)
  assert.equal(created.statusCode,200,created.body)
  async function approve(title,tag,when,org='parks'){
    const id=randomUUID()
    const snapshot={status:'review',title,tag,body:'Учёт завершён\nСтарая подпись',eventDate:'2026-03-05',versions:{vk:'Текст VK\nСтарая подпись',telegram:'Закрытый вариант'},rubricSignature:'Старая подпись'}
    await pool.query('INSERT INTO materials(id,org_id,title,content) VALUES($1,$2,$3,$4)',[id,org,title,{...snapshot,status:'ready'}])
    await pool.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by,approved_at) SELECT $1,1,$2,$3,enabled_since+$4::interval FROM interagency_rules WHERE source_org='parks' AND target_org='ministry'",[id,snapshot,org==='parks'?actor:other,when])
    return id
  }
  await pool.query("UPDATE interagency_rules SET enabled_since='2026-03-05 09:00:00.123456Z'")
  await approve('До включения','Новости','-1 microsecond')
  await approve('Другая рубрика','Дайджест','1 second')
  await approve('Другое учреждение','Новости','1 second','ministry')
  const id=await approve('Новая тема','Новости','1 second')
  const run=()=>db.transaction(tx=>offerApproved(tx,'parks','ministry'))
  await pool.query('UPDATE process_worker_control SET paused=true')
  assert.deepEqual(await run(),{offered:0,skipped:0})
  assert.equal((await req('POST',base+'/ministry/run',{})).statusCode,409)
  await pool.query('UPDATE process_worker_control SET paused=false')
  const passes=await Promise.all([run(),run()])
  assert.deepEqual(passes.map(p=>p.offered).sort(),[0,1])
  const {rows:[result],rowCount}=await pool.query('SELECT source_material_id,snapshot,event_id,status FROM interagency_transfers')
  assert.equal(rowCount,1)
  assert.equal(result.source_material_id,id)
  assert.equal(result.status,'offered')
  assert.equal(result.snapshot.body,'Учёт завершён')
  assert.deepEqual(result.snapshot.versions,{vk:'Текст VK'})
  assert.equal((await pool.query('SELECT event_id FROM materials WHERE id=$1',[id])).rows[0].event_id,result.event_id)
  const list=await req('GET',base)
  assert.equal(list.json().attempts.length,1)
  assert.equal(list.json().attempts[0].outcome,'offered')
  assert.equal(list.json().attempts[0].title,'Новая тема')
  await approve('После отзыва прав','Новости','2 seconds')
  await pool.query("UPDATE memberships SET role='editor' WHERE user_id=$1",[actor])
  assert.deepEqual(await run(),{offered:0,skipped:0})
  assert.equal((await req('POST',base+'/ministry/run',{})).statusCode,403)
  assert.equal((await req('GET',base,undefined,other)).statusCode,403)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM interagency_transfers')).rows[0].n,1)
})
