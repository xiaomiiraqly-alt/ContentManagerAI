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
import {registerInteragencyReview} from '../server/interagency-review.mjs'
import {publicationText} from '../src/editor-data.js'

test('получатель отдельно решает судьбу версий и сохраняет свои подписи',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'transfer-review-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'}),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','002','006','020','042','043','058','061'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const actor=randomUUID(),sender=randomUUID()
  await pool.query("INSERT INTO users (id,login,hash) VALUES ($1,'editor','fixture'),($2,'sender','fixture')",[actor,sender])
  await pool.query("INSERT INTO memberships VALUES($1,'ministry','editor'),($2,'parks','admin')",[actor,sender])
  await pool.query("INSERT INTO editorial_rubrics VALUES($1,'ministry','Новости','Новости','Подпись министерства')",[randomUUID()])
  const snapshot={title:'Новости',body:'Исходный текст',versions:{vk:'Текст VK'},tag:'Новости',eventDate:'2027-03-05'}
  async function offer(mode){
    const event=randomUUID(),source=randomUUID(),id=randomUUID()
    await pool.query("INSERT INTO editorial_events(id,title,created_by) VALUES($1,'Повод',$2)",[event,sender])
    await pool.query("INSERT INTO materials(id,org_id,title,event_id) VALUES($1,'parks','Исходный',$2)",[source,event])
    await pool.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,$2,$3)",[source,snapshot,sender])
    await pool.query("INSERT INTO interagency_transfers(id,source_org,target_org,source_material_id,source_revision,event_id,snapshot,mode,interval_minutes,platforms,allowed_rubrics,instructions,offered_by) VALUES($1,'parks','ministry',$2,1,$3,$4,$5,20,ARRAY['vk'],ARRAY['Новости'],'',$6)",[id,source,event,snapshot,mode,sender])
    return {event,source,id}
  }
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerInteragencyReview(app,drizzle(pool),async req=>({id:req.headers.actor}),fail)
  function request(id,data={decision:'accept'},identity=actor,org='ministry'){
    return app.inject({method:'POST',url:'/api/organizations/'+org+'/transfers/'+id+'/review',headers:{actor:identity},payload:data})
  }
  const exact=await offer('exact')
  assert.equal((await request(exact.id,{decision:'accept'},sender)).statusCode,403)
  assert.equal((await request(exact.id,{decision:'accept'},sender,'parks')).statusCode,404)
  assert.equal((await request(exact.id,{decision:'accept',body:'Подмена'})).statusCode,422)
  await pool.query("INSERT INTO manual_placements(material_id,revision,channel_id,confirmed_by,confirmed_at) VALUES($1,1,'parks-vk',$2,'2027-03-04 20:45:15Z')",[exact.source,sender])
  const responses=await Promise.all([request(exact.id),request(exact.id)])
  for(const row of responses)assert.equal(row.statusCode,200,row.body)
  const {id}=responses[0].json()
  assert.equal(responses[1].json().id,id)
  const {rows:[result]}=await pool.query('SELECT event_id,planned_on::text AS day,content FROM materials WHERE id=$1',[id])
  assert.equal(result.event_id,exact.event)
  assert.equal(result.day,'2027-03-05')
  assert.equal(result.content.time,'00:06')
  assert.equal(result.content.status,'draft')
  assert.deepEqual(result.content.placed,[])
  assert.equal(result.content.body,snapshot.body)
  assert.equal(publicationText(result.content,'vk'),'Текст VK\n\nПодпись министерства')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM material_approvals WHERE material_id=$1',[id])).rows[0].n,0)
  assert.equal((await request(exact.id,{decision:'decline'})).statusCode,409)
  const adapt=await offer('adapt')
  const revised=await request(adapt.id,{decision:'accept',title:'Ручной заголовок',body:'Ручной текст'})
  assert.equal(revised.statusCode,200,revised.body)
  const adapted=(await pool.query('SELECT content FROM materials WHERE id=$1',[revised.json().id])).rows[0].content
  assert.equal(adapted.date,'')
  assert.equal(adapted.time,'')
  assert.equal(adapted.body,'Ручной текст')
  assert.deepEqual(adapted.versions,{})
  const independent=await offer('independent')
  assert.equal((await request(independent.id)).statusCode,422)
  const occupied=randomUUID()
  const manual={body:'Ручные правки учреждения',status:'ready',facts:[{claim:'Сверено редактором'}]}
  await pool.query("INSERT INTO materials(id,org_id,title,event_id,revision,body,content) VALUES($1,'ministry','Не менять',$2,4,$3,$4)",
    [occupied,independent.event,manual.body,manual])
  const payload={decision:'accept',title:'Отдельная версия',body:'Самостоятельная публикация'}
  const accepted=await Promise.all([request(independent.id,payload),request(independent.id,payload)])
  for(const response of accepted)assert.equal(response.statusCode,200,response.body)
  const variant=accepted[0].json().id
  assert.equal(accepted[1].json().id,variant)
  assert.notEqual(variant,occupied)
  const linked=(await pool.query("SELECT id,title,body,content,event_id,revision,interagency_variant FROM materials WHERE event_id=$1 AND org_id='ministry' ORDER BY interagency_variant",[independent.event])).rows
  assert.equal(linked.length,2)
  assert.deepEqual(linked[0],{id:occupied,title:'Не менять',body:manual.body,content:manual,event_id:independent.event,revision:4,interagency_variant:false})
  assert.equal(linked[1].id,variant)
  assert.equal(linked[1].event_id,independent.event)
  assert.equal(linked[1].interagency_variant,true)
  assert.equal(linked[1].content.status,'draft')
  assert.equal(linked[1].content.body,payload.body)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM material_approvals WHERE material_id=$1',[variant])).rows[0].n,0)
  await assert.rejects(pool.query("INSERT INTO materials(id,org_id,title,event_id) VALUES($1,'ministry','Вторая основная',$2)",[randomUUID(),independent.event]),{code:'23505'})
  const declined=await offer('independent')
  assert.deepEqual((await request(declined.id,{decision:'decline'})).json(),{id:null,status:'declined'})
  assert.deepEqual((await request(declined.id,{decision:'decline'})).json(),{id:null,status:'declined'})
})
