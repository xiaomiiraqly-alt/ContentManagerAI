import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {zipSync,strToU8} from 'fflate'
import {applySeries,reviseSeriesDrafts} from '../server/series-planning.mjs'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import {editorialMigration} from './editorial-migration-fixture.mjs'
import EmbeddedPostgres from 'embedded-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import Fastify from 'fastify'
import {registerProductionEvents} from '../server/production-events.mjs'
import {scanPass} from '../server/scan-quarantine.mjs'
import {generateDueEcology} from '../server/ecology-planning.mjs'
import {sortNextIntake} from '../server/intake-sorting.mjs'

test('из входящей заявки в повод, версия, запрос сведений, пакет календаря и автодата',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'intake-plan-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool)
  t.after(async()=>{await closePool();await pg.stop()})

  for(const name of ['001','002','006','008','012','024','025','026','027','028','029','030','031','032','033','034','035','036','037','038','039','040','041','047','054','076','082','090','101','114','124','134','146']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  await editorialMigration(pool,['memberships','intake_api_credentials'])
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY, org_id text, state text DEFAULT 'quarantine', name text, sha256 text, bytes bigint)")
  for(const name of ['018','019'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const switches=await readFile(new URL('../server/104.sql',import.meta.url),'utf8')
  await pool.query(switches.slice(0,switches.indexOf('ALTER TABLE deferred_editor_ai')))
  const switchScope=await readFile(new URL('../server/137.sql',import.meta.url),'utf8')
  await pool.query(switchScope.slice(switchScope.indexOf('CREATE FUNCTION automation_for_channels')))
  const actor=randomUUID(),intake=randomUUID(),event=randomUUID(),material=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'owner','test')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin')",[actor])
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks','Учёт','Наблюдали 8 птиц.',$2)",[intake,{intake:true,status:'draft',intakeDetails:{place:'Лес'}}])
  const app=Fastify()
  const secret=randomUUID(),env={FILE_ROOT:await mkdtemp(join(tmpdir(),'bot-')),
    INTAKE_BOT_CREDENTIALS_JSON:JSON.stringify({shared:{secret,token:'fixture'}}),
    INTAKE_BOT_ENDPOINTS_JSON:JSON.stringify(['telegram','max'].map(provider=>({provider,organization:'parks',chat:'55',secret,token:'fixture'})))}
  const sent=[],child=randomUUID()
  let modelAnswer
  registerProductionEvents(app,db,()=>({id:actor}),(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},{env,read:async()=>({raw:Buffer.from('<article>Источник сообщает о восьми птицах.</article>'),contentType:'text/html'}),generate:async()=>({status:200,model:'fixture',data:{text:JSON.stringify(modelAnswer)}}),transport:{
    download:async()=>Buffer.from('original'),send:async(provider,token,receipt,body)=>{sent.push({provider,body});return '17'}
  }})
  t.after(()=>app.close())
  async function req(method,url,payload,code=200){
    const res=await app.inject({method,url:'/api/'+url,payload})
    assert.equal(res.statusCode,code,res.body)
    return res.json()
  }
  assert.equal((await app.inject({url:'/api/intake-bots/parks/max',method:'POST',headers:{'x-max-bot-api-secret':secret},payload:{}})).statusCode,410)
  {
    const provider='telegram',header='x-telegram-bot-api-secret-token',payload={message:{chat:{id:55},message_id:4,text:'Данные из бота',document:{file_id:'original',file_name:'doc.txt'}}}
    const params={url:'/api/intake-bots/telegram',method:'POST',payload}
    assert.equal((await app.inject(params)).statusCode,403)
    params.headers={[header]:secret}
    const result=await app.inject(params);assert.equal(result.statusCode,200);assert(result.json().id)
    assert.equal((await app.inject(params)).json().id,result.json().id)
    assert.equal((await app.inject({...params,url:'/api/intake-bots/parks/telegram'})).json().id,result.json().id)
    assert.deepEqual((await app.inject({...params,payload:{message:{chat:{id:999},message_id:4,text:'Другой чат'}}})).json(),{accepted:false})
    assert.equal((await req('GET','organizations/parks/intake-bot-settings')).rows.length,1)
    const categoryList='organizations/parks/intake-tracking?category=news'
    assert.equal((await req('GET',categoryList)).rows.length,0)
    assert.ok(await sortNextIntake(db,async(_db,owner,input)=>{
      assert.equal(owner.id,actor);assert.equal(input.allowExternal,false)
      assert.match(input.body,/Данные из бота/)
      return {status:429}
    }))
    assert.equal((await req('GET','organizations/parks/intake-tracking?category=unsorted')).rows.find(r=>r.id===result.json().id).sortingState,'deferred')
    await req('POST','organizations/parks/intake-tracking/'+result.json().id+'/sort',{})
    let generated=0
    await Promise.all([1,2].map(()=>sortNextIntake(db,async()=>{
      generated++;return {status:200,model:'local-test',data:{text:'{"category":"news"}'}}
    })))
    assert.equal(generated,1)
    const sorted=(await req('GET',categoryList)).rows
    assert.equal(sorted.length,1);assert.equal(sorted[0].id,result.json().id);assert.equal(sorted[0].sortingModel,'local-test')
    const source=(await pool.query('SELECT content FROM materials WHERE id=$1',[result.json().id])).rows[0].content
    assert.equal(source.intakeAssetIds.length,1);assert.equal((await readFile(join(env.FILE_ROOT,source.intakeAssetId))).toString(),'original')
    await scanPass(pool,env.FILE_ROOT,async path=>{assert.equal((await readFile(path)).toString(),'original');return 'clean'})
    assert.equal((await pool.query('SELECT state FROM assets WHERE id=$1',[source.intakeAssetId])).rows[0].state,'clean')
    const question={id:randomUUID(),body:'Уточните дату.'},path='organizations/parks/intake-tracking/'+result.json().id+'/questions'
    assert.equal((await req('POST',path,question)).state,'sent');await req('POST',path,question)
    assert.equal(sent.filter(s=>s.provider===provider).length,1)
    const reply={message:{chat:{id:55},message_id:6,reply_to_message:{message_id:17},text:'Сегодня'}}
    assert.equal((await app.inject({...params,payload:reply})).statusCode,200)
    assert.equal((await req('GET',path))[0].reply,'Сегодня')

  }
  {
    const settings='organizations/ministry/intake-bot-settings'
    await req('GET',settings,undefined,403)
    await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[actor])
    const chat={provider:'telegram',chat:'55',credential:'shared',revision:0,enabled:true}
    await req('PUT',settings,chat,409)
    await req('PUT',settings,{...chat,chat:'77'})
    const params={method:'POST',url:'/api/intake-bots/telegram',headers:{'x-telegram-bot-api-secret-token':secret},
      payload:{channel_post:{chat:{id:77},message_id:10,text:'Сообщение второй организации'}}}
    const routed=await app.inject(params);assert.equal(routed.statusCode,200)
    assert.equal((await pool.query('SELECT org_id FROM materials WHERE id=$1',[routed.json().id])).rows[0].org_id,'ministry')
    await req('PUT',settings,{...chat,chat:'77',revision:1,enabled:false})
    assert.deepEqual((await app.inject(params)).json(),{accepted:false})
    await pool.query("DELETE FROM memberships WHERE org_id='ministry' AND user_id=$1",[actor])
  }
  const route='organizations/parks/',inbox=route+'intake-tracking/'+intake,events=route+'production-events/'+event
  const archive=randomUUID(),content={intake:true,status:'draft',platforms:['telegram'],intakeDetails:{place:'Лес',reference:'https://example.org/source'},intakeAssetIds:[archive]}
  await pool.query("INSERT INTO assets(id,name,org_id,state) VALUES($1,'notes.zip','parks','clean')",[archive])
  await writeFile(join(env.FILE_ROOT,archive),zipSync({'evidence.txt':strToU8('Зафиксированы следы.')}))
  await pool.query('UPDATE materials SET content=$2 WHERE id=$1',[intake,content])
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks','Полевой журнал','Дополнение источника',$2)",[child,{intake:true,status:'draft'}])
  assert.equal((await req('POST',inbox+'/evidence',{})).sources.length,2)
  modelAnswer={claims:['Зафиксированы следы.','Выдумка.'],suggestion:{participants:'Недостоверное имя',place:'Лес',channels:['telegram'],versions:['Подсчёт птиц']},similar:[child]}
  const suggested=await req('POST',inbox+'/proposal',{useAi:true})
  assert.deepEqual(suggested.claims,['Зафиксированы следы.']);assert.equal(suggested.suggestion.participants,'');assert.equal(suggested.matches[0].id,child)
  await req('POST',inbox+'/merge',{child});await req('POST',inbox+'/merge',{child})
  const p=await req('POST',inbox+'/proposal',{})
  assert(p.claims.includes('Дополнение источника'));assert(p.claims.includes('Источник сообщает о восьми птицах.'))
  assert(p.missing.includes('Дата события'));assert(p.claims.includes('Наблюдали 8 птиц.'))
  const add={suggestion:{...suggested.suggestion,date:'2026-07-14'},existing:false,id:event,title:p.title,revision:p.revision,claims:[p.claims[0]]}
  await req('POST',inbox+'/event',{...add,claims:['Чужая выдумка']},422)
  await req('POST',inbox+'/event',add);await req('POST',inbox+'/event',add)
  await req('POST',events+'/material',{id:material,title:'Отчёт',platforms:['telegram']})
  await req('POST',events+'/material',{id:material,title:'Отчёт',platforms:['telegram']})
  const e=await req('GET',events)
  assert.equal(e.ownerId,actor);assert.equal(e.facts.length,1);assert.equal(e.facts[0].state,'unconfirmed');assert(e.facts[0].materialIds.includes(material))
  await pool.query("UPDATE materials SET content=content||jsonb_build_object('status','ready') WHERE id=$1",[material])
  const {checkedBy,checkedAt,...fact}=e.facts[0]
  await req('PUT',events,{revision:e.revision,title:e.title,ownerId:actor,organizer:'Парк',attachmentIds:[archive],description:e.description,eventDate:'',validUntil:'',materialIds:e.materials.map(m=>m.id),
    mutation:randomUUID(),facts:[{...fact,sourceUrl:'https://example.org/observation',sourceDate:'2026-01-02',state:'confirmed'}]})
  const updated=await req('GET',events);assert.equal(updated.organizer,'Парк');assert(updated.attachmentIds.includes(archive))
  assert(updated.assets.some(a=>a.id===archive && a.state==='clean'))
  const derived=(await pool.query('SELECT content,revision FROM materials WHERE id=$1',[material])).rows[0]
  assert.equal(derived.content.status,'review');assert(derived.content.sourceConflict.includes('Наблюдали'))
  await req('PUT',inbox,{revision:0,assignee:actor,status:'waiting',requestedDetails:'Когда проводили учёт?'})
  const task=(await req('GET',route+'production-tasks')).rows[0]
  const reply={id:randomUUID(),body:'Вчера.'}
  await req('POST',route+'production-tasks/'+task.id+'/comments',reply);await req('POST',route+'production-tasks/'+task.id+'/comments',reply)
  assert.equal((await req('GET',route+'production-tasks')).rows[0].comments.length,1)
  const copy={id:randomUUID(),items:[{id:material,revision:derived.revision}],copy:true}
  const batch=await req('POST','calendar-changes',copy);assert.deepEqual(await req('POST','calendar-changes',copy),batch)
  const notifications=await req('GET','fact-notices?organization=parks')
  assert(notifications.some(n=>n.material===material));await req('POST','fact-notices/'+notifications[0].id+'/review',{})
  const context=await req('GET','calendar-context');assert(context[material].events.includes(e.title));assert(context[material].related.includes('Учёт'))
  const template={name:'Редакторский маршрут',steps:[{title:'Проверить',assigned:actor},{title:'Одобрить',assigned:actor}],revision:0}
  await req('PUT',route+'approval-paths',template);await req('POST',route+'approval-paths/'+material,{action:'install',name:template.name,revision:derived.revision})
  await req('POST',route+'approval-paths/'+material,{action:'approve',ordinal:1,revision:derived.revision},403)
  await assert.rejects(pool.query("UPDATE materials SET content=content||jsonb_build_object('status','ready') WHERE id=$1",[material]))
  for(const ordinal of [0,1])await req('POST',route+'approval-paths/'+material,{action:'approve',ordinal,revision:derived.revision})
  assert((await req('GET',route+'approval-paths/'+material)).every(s=>s.approved_at))
  await pool.query("UPDATE materials SET body='Исправлен текст' WHERE id=$1",[material]);assert((await req('GET',route+'approval-paths/'+material)).every(s=>!s.approved_at))
  const day=(await pool.query("SELECT (now() AT TIME ZONE 'Europe/Moscow')::date::text AS day")).rows[0].day
  const eco=randomUUID()
  await req('POST',route+'ecology',{id:eco,series:[{title:'Анонс',offset:-1},{title:'Итоги',offset:1}],title:'День наблюдений',date:day,end:'',lead:1,sourceDate:day,
    url:'https://example.org/calendar',excerpt:'День наблюдений',region:'Местный',rubric:'Новости',kind:'Событие',automatic:true})
  assert.equal(await generateDueEcology(db),1);assert.equal(await generateDueEcology(db),0)
  const issues=await req('GET',route+'ecology/'+eco+'/series');assert.equal(issues.length,2);assert.equal(issues[1].previous_id,issues[0].id)
  await req('POST','joint-plan/preview',{organizations:['parks','ministry'],from:day,to:day},403)
  await req('POST','joint-plan/preview',{organizations:['parks'],from:day,to:day})
  await pool.query('UPDATE weekly_series SET enabled=false')
  await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[actor])
  const ideas=[]
  for(const org of ['parks','parks','ministry']){
    const id=randomUUID(),factId=randomUUID();ideas.push(id)
    await pool.query("INSERT INTO materials(id,org_id,title,content) VALUES($1,$2,'Плановая тема',$3)",[id,org,{status:'draft',platforms:['telegram'],tag:'Новости',facts:[{sourceId:factId,verified:true}],sources:[{id:factId}]}])
  }
  await pool.query("INSERT INTO content_matrices VALUES('ministry','all',$1,1) ON CONFLICT DO NOTHING",[JSON.stringify([{name:'Новости',tags:['Новости'],min:0,max:null,target:100}])])
  await pool.query('CREATE VIEW confirmed_channel_placements AS SELECT material_id,revision,channel_id,confirmed_at FROM manual_placements')
  await pool.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,'{}',$2)",[intake,actor])
  await pool.query("INSERT INTO manual_placements VALUES($1,1,'parks-telegram',$2,'2026-01-01T10:30:00Z')",[intake,actor])
  await pool.query("INSERT INTO placement_statistics(material_id,revision,channel_id,observed_at,source,metrics,recorded_by) VALUES($1,1,'parks-telegram',now(),'manual',$2,$3)",[intake,{views:50},actor])
  modelAnswer={preferred:ideas.slice(0,2),times:{[ideas[0]]:'13:30',[ideas[1]]:'09:45'}}
  const ranking=await req('POST',route+'idea-ranking',{from:day,to:day,platform:'',tag:'',dailyLimit:2,mode:'ideas'})
  assert.equal(ranking.rows[0].id,ideas[0]);assert.equal(ranking.rows[0].time,'13:30');assert(ranking.rows.some(r=>r.id===ideas[1] && !r.time))
  const prep={organizations:['parks','ministry'],from:day,to:day},initial=await req('POST','joint-plan/preview',prep)
  assert.equal(initial.length,2)
  const removed=initial.find(r=>r.org==='parks'),keep=initial.find(r=>r.org==='ministry')
  prep.options={parks:{excluded:[removed.id]},ministry:{pins:[keep]}}
  const revised=await req('POST','joint-plan/preview',prep)
  assert.equal(revised.length,2);assert(revised.some(r=>r.id===keep.id));assert(!revised.some(r=>r.id===removed.id))
  assert.equal((await req('POST','joint-plan/apply',{...prep,selected:revised})).scheduled,2)
  const series=(await pool.query("UPDATE weekly_series SET enabled=true,recurrence=$1,starts_on=$2,ends_on=($2::date+5),sequence_titles=$3 WHERE id=(SELECT id FROM weekly_series WHERE org_id='parks' LIMIT 1) RETURNING *",[{kind:'daily'},day,JSON.stringify(['Анонс','Итоги'])])).rows[0]
  assert.equal((await applySeries(db,{id:actor},'parks',[{id:series.id,date:day,revision:series.revision}])).created,1)
  const future=(await pool.query('SELECT ($1::date+2)::text AS day',[day])).rows[0].day
  const changed=(await pool.query("UPDATE weekly_series SET recurrence=$2 WHERE id=$1 RETURNING *",[series.id,{kind:'dates',dates:[future]}])).rows[0]
  assert.equal(await db.transaction(tx=>reviseSeriesDrafts(tx,'parks',changed,'future')),1)
  const moved=(await pool.query('SELECT planned_on::text AS day FROM materials WHERE weekly_series_id=$1',[series.id])).rows[0]
  assert.equal(moved.day,future)

})
