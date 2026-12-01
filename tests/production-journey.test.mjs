import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import EmbeddedPostgres from 'embedded-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import Fastify from 'fastify'
import {registerProductionEvents} from '../server/production-events.mjs'
import {generateDueEcology} from '../server/ecology-planning.mjs'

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

  for(const name of ['001','006','024','025','026','027','028','032','033','034','035','037','039','054','076','090','101','114','124','134']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY, org_id text, state text DEFAULT 'quarantine', name text, sha256 text, bytes bigint)")
  for(const name of ['018','019'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const actor=randomUUID(),intake=randomUUID(),event=randomUUID(),material=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'owner','test')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin')",[actor])
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks','Учёт','Наблюдали 8 птиц.',$2)",[intake,{intake:true,status:'draft',intakeDetails:{place:'Лес'}}])
  const app=Fastify()
  const secret=randomUUID(),env={FILE_ROOT:await mkdtemp(join(tmpdir(),'bot-')),INTAKE_BOT_ENDPOINTS_JSON:JSON.stringify(['telegram','max'].map(provider=>({provider,organization:'parks',chat:'55',secret,token:'fixture'})))}
  const sent=[]
  registerProductionEvents(app,db,()=>({id:actor}),(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},{env,transport:{
    download:async()=>Buffer.from('original'),send:async(provider,token,receipt,body)=>{sent.push({provider,body});return '17'}
  }})
  t.after(()=>app.close())
  async function req(method,url,payload,code=200){
    const res=await app.inject({method,url:'/api/'+url,payload})
    assert.equal(res.statusCode,code,res.body)
    return res.json()
  }
  for(const [provider,header,payload] of [['telegram','x-telegram-bot-api-secret-token',{message:{chat:{id:55},message_id:4,text:'Данные из бота',document:{file_id:'original',file_name:'doc.txt'}}}],
    ['max','x-max-bot-api-secret',{update_type:'message_created',message:{recipient:{chat_id:55},body:{mid:'aa',text:'Отметка',attachments:[{type:'file',filename:'doc.txt',payload:{url:'https://example.org/doc.txt'}}]}}}]]){
    const params={url:'/api/intake-bots/parks/'+provider,method:'POST',payload}
    assert.equal((await app.inject(params)).statusCode,403)
    params.headers={[header]:secret}
    const result=await app.inject(params);assert.equal(result.statusCode,200);assert(result.json().id)
    assert.equal((await app.inject(params)).json().id,result.json().id)
    const source=(await pool.query('SELECT content FROM materials WHERE id=$1',[result.json().id])).rows[0].content
    assert.equal(source.intakeAssetIds.length,1);assert.equal((await readFile(join(env.FILE_ROOT,source.intakeAssetId))).toString(),'original')
    const question={id:randomUUID(),body:'Уточните дату.'},path='organizations/parks/intake-tracking/'+result.json().id+'/questions'
    assert.equal((await req('POST',path,question)).state,'sent');await req('POST',path,question)
    assert.equal(sent.filter(s=>s.provider===provider).length,1)
    const reply=provider==='telegram'?{message:{chat:{id:55},message_id:6,reply_to_message:{message_id:17},text:'Сегодня'}}:
      {update_type:'message_created',message:{recipient:{chat_id:55},link:{mid:'17'},body:{mid:'bb',text:'Сегодня'}}}
    assert.equal((await app.inject({...params,payload:reply})).statusCode,200)
    assert.equal((await req('GET',path))[0].reply,'Сегодня')

  }
  const route='organizations/parks/',inbox=route+'intake-tracking/'+intake,events=route+'production-events/'+event
  const p=await req('POST',inbox+'/proposal',{})
  assert(p.missing.includes('Дата события'));assert(p.claims.includes('Наблюдали 8 птиц.'))
  const add={existing:false,id:event,title:p.title,revision:p.revision,claims:[p.claims[0]]}
  await req('POST',inbox+'/event',{...add,claims:['Чужая выдумка']},422)
  await req('POST',inbox+'/event',add);await req('POST',inbox+'/event',add)
  await req('POST',events+'/material',{id:material,title:'Отчёт',platforms:['telegram']})
  await req('POST',events+'/material',{id:material,title:'Отчёт',platforms:['telegram']})
  const e=await req('GET',events)
  assert.equal(e.ownerId,actor);assert.equal(e.facts.length,1);assert.equal(e.facts[0].state,'unconfirmed');assert(e.facts[0].materialIds.includes(material))
  await pool.query("UPDATE materials SET content=content||jsonb_build_object('status','ready') WHERE id=$1",[material])
  const {checkedBy,checkedAt,...fact}=e.facts[0]
  await req('PUT',events,{revision:e.revision,title:e.title,ownerId:actor,description:e.description,eventDate:'',validUntil:'',materialIds:e.materials.map(m=>m.id),
    mutation:randomUUID(),facts:[{...fact,sourceUrl:'https://example.org/observation',sourceDate:'2026-01-02',state:'confirmed'}]})
  const derived=(await pool.query('SELECT content,revision FROM materials WHERE id=$1',[material])).rows[0]
  assert.equal(derived.content.status,'review');assert(derived.content.sourceConflict.includes('Наблюдали'))
  await req('PUT',inbox,{revision:0,assignee:actor,status:'waiting',requestedDetails:'Когда проводили учёт?'})
  const task=(await req('GET',route+'production-tasks')).rows[0]
  const reply={id:randomUUID(),body:'Вчера.'}
  await req('POST',route+'production-tasks/'+task.id+'/comments',reply);await req('POST',route+'production-tasks/'+task.id+'/comments',reply)
  assert.equal((await req('GET',route+'production-tasks')).rows[0].comments.length,1)
  const copy={id:randomUUID(),items:[{id:material,revision:derived.revision}],copy:true}
  const batch=await req('POST','calendar-changes',copy);assert.deepEqual(await req('POST','calendar-changes',copy),batch)
  const day=(await pool.query("SELECT (now() AT TIME ZONE 'Europe/Moscow')::date::text AS day")).rows[0].day
  const eco=randomUUID()
  await req('POST',route+'ecology',{id:eco,series:[{title:'Анонс',offset:-1},{title:'Итоги',offset:1}],title:'День наблюдений',date:day,end:'',lead:1,sourceDate:day,
    url:'https://example.org/calendar',excerpt:'День наблюдений',region:'Местный',rubric:'Новости',kind:'Событие',automatic:true})
  assert.equal(await generateDueEcology(db),1);assert.equal(await generateDueEcology(db),0)
  const issues=await req('GET',route+'ecology/'+eco+'/series');assert.equal(issues.length,2);assert.equal(issues[1].previous_id,issues[0].id)
  await req('POST','joint-plan/preview',{organizations:['parks','ministry'],from:day,to:day},403)
  await req('POST','joint-plan/preview',{organizations:['parks'],from:day,to:day})
})
