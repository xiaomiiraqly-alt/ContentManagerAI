import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {readFile,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerOperationsOverview} from '../server/operations-overview.mjs'

test('оперативный обзор считает доступные карточки, задачи и подтверждённые назначения',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-overview-')),user:'postgres',port,password,
    persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','002','003','020','024','025','042','043','051','062','076']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const both=randomUUID(),onlyParks=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'both','fixture'),($2,'parks','fixture')",[both,onlyParks])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','viewer'),($1,'ministry','viewer'),($2,'parks','editor')",[both,onlyParks])
  const day=(await pool.query("SELECT (now() AT TIME ZONE 'Europe/Moscow')::date::text AS today")).rows[0].today
  const shared=randomUUID(),old=randomUUID(),legacy=randomUUID()
  await pool.query("INSERT INTO editorial_events(id,title,created_by,created_at) VALUES($1,'Общий повод',$4,now()),($2,'Старый повод',$4,now()-interval '10 days'),($3,'Без даты регистрации',$4,NULL)",[shared,old,legacy,both])
  async function card(name,org,offset,content,event=null){
    const id=randomUUID()
    await pool.query('INSERT INTO materials(id,title,org_id,planned_on,content,event_id) VALUES($1,$2,$3,$4::date+$5::integer,$6,$7)',
      [id,name,org,day,offset,content,event])
    return id
  }
  const first=await card('Сегодня две площадки','parks',0,{status:'review',time:'10:00',platforms:['telegram','vk'],imageAssetId:randomUUID()},shared)
  const last=await card('Седьмой день','parks',6,{status:'draft',platforms:['max'],channelFiles:{max:[{id:randomUUID()}]}},old)
  const future=await card('За границей недели','parks',7,{status:'published',image:'data:image/png;base64,abc'},legacy)
  await card('Вчера','parks',-1,{status:'draft',platform:'vk'})
  const foreign=await card('Карточка министерства','ministry',0,{status:'draft',platform:'telegram',channelFiles:{vk:[{id:randomUUID()}]}},shared)
  await pool.query("INSERT INTO revision_tasks(material_id,assignee,due_on,reason,returned_revision,closed) VALUES($1,$5,$6::date-1,'Просрочено',1,false),($2,$5,$6::date-1,'Закрытая',1,true),($3,$5,$6::date,'Срок сегодня',1,false),($4,$5,$6::date-2,'Чужая задача',1,false)",[first,last,future,foreign,both,day])
  const taskIds=[]
  for(let i=0;i<31;i++){
    const id=await card('Задача '+String(i).padStart(2,'0'),'parks',null,{status:'draft'})
    taskIds.push(id)
    await pool.query("INSERT INTO revision_tasks(material_id,assignee,due_on,reason,returned_revision) VALUES($1,$2,$3::date-1,'Исправить',1)",[id,both,day])
  }
  await pool.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,jsonb_build_object('date',$2::date::text),$3),($1,2,jsonb_build_object('date',($2::date-1)::text),$3)",[first,day,both])
  await pool.query("INSERT INTO manual_placements(material_id,revision,channel_id,confirmed_by) VALUES($1,1,'parks-vk',$2),($1,2,'parks-telegram',$2)",[first,both])
  await pool.query("INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,state) VALUES($1,$4,1,'parks-telegram',$5,'unknown'),($2,$4,1,'parks-vk',$5,'failed'),($3,$4,2,'parks-telegram',$5,'failed')",
    [randomUUID(),randomUUID(),randomUUID(),first,both])
  await pool.query("UPDATE channels SET url='https://example.test/vk',external_id='fixture' WHERE id='parks-vk'")
  await pool.query("INSERT INTO ecology_dates(id,org_id,title,event_date,lead_days,source_url,source_excerpt,source_date,material_id) VALUES($1,'parks','День природы',$3::date+29,4,'https://example.test','Календарь',$3,$4),($2,'parks','Позже',$3::date+30,4,'https://example.test','Календарь',$3,NULL)",[randomUUID(),randomUUID(),day,last])
  await pool.query("INSERT INTO feed_sources(id,org_id,url,title) VALUES($1,'parks','https://example.test/rss','Тест')",[randomUUID()])
  for(const [suffix,days,decision] of [['новая',0,'pending'],['отклонена',0,'dismissed'],['давняя',9,'pending']]){
    await pool.query("INSERT INTO feed_candidates(id,org_id,feed_url,entry_key,article_url,title,discovered_at,imported_by,decision) VALUES($1,'parks','https://example.test/rss',$2,$3,$2,now()-$4::int*interval '1 day',$5,$6)",
      [randomUUID(),suffix,'https://example.test/'+suffix,days,both,decision])
  }
  registerOperationsOverview(app,drizzle(pool),async req=>({id:req.headers.actor}),(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})})
  async function view(section,organization='parks',page=0,actor=onlyParks){
    const response=await app.inject({url:'/api/operations/overview?'+new URLSearchParams({section,organization,page}),headers:{actor}})
    assert.equal(response.statusCode,200,response.body)
    return response.json()
  }
  const expected={today:1,week:2,working:33,review:1,overdue:32,noMedia:32,events:1,ideas:1,ecology:1,channels:3,errors:1,plan:3}
  for(const [section,n] of Object.entries(expected)){
    const result=await view(section)
    assert.equal(result.today,day)
    assert.deepEqual(result.counts,expected)
    assert.equal(result.rows.length,Math.min(n,30))
    assert.ok(result.rows.every(row=>row.org==='parks' && row.id && row.title && row.detail && row.kind))
  }
  const tasks=await view('overdue'),next=await view('overdue','parks',1)
  assert.equal(tasks.hasMore,true)
  assert.equal(next.hasMore,false)
  assert.deepEqual(new Set([...tasks.rows,...next.rows].map(row=>row.materialId)),new Set([first,...taskIds]))
  assert.deepEqual((await view('plan')).organizationStats,[{org:'parks',planned:3,fulfilled:1}])
  const plan=(await view('plan')).rows
  assert.ok(plan.some(row=>row.materialId===first && row.detail.includes('vk · Размещение подтверждено')))
  assert.ok(plan.some(row=>row.materialId===first && row.detail.includes('telegram · Ожидает подтверждения')))
  assert.match((await view('errors')).rows[0].detail,/сверка/)
  assert.match((await view('channels')).rows.find(row=>row.id==='parks-vk').detail,/адрес и внешний идентификатор · доступность не проверена/)
  assert.equal((await view('ideas')).rows[0].title,'новая')
  assert.equal((await view('events')).rows[0].id,shared)
  const limited=await view('overdue','all')
  assert.deepEqual(limited.counts,expected)
  const all=await view('events','all',0,both)
  assert.equal(all.counts.events,1)
  assert.equal(all.counts.today,2)
  assert.equal(all.counts.noMedia,33)
  assert.equal(all.counts.overdue,33)
  assert.deepEqual(all.organizationStats,[{org:'ministry',planned:1,fulfilled:0},{org:'parks',planned:3,fulfilled:1}])
  const denied=await app.inject({url:'/api/operations/overview?organization=ministry',headers:{actor:onlyParks}})
  assert.equal(denied.statusCode,403)
})
