import {restoredDeliveryCommand} from '../server/prepare-restored-db.mjs'
import {linkArchiveOriginals} from '../server/archive-originals.mjs'
import {registerTelegramUpdates} from '../server/telegram-updates.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import {z} from 'zod'
import {testDatabasePool} from './test-database-pool.mjs'
import {registerDeliveryRoutes} from '../server/delivery-routes.mjs'
import {registerPlacementOperations} from '../server/placement-operations.mjs'
import {registerPlacementStatistics} from '../server/placement-statistics.mjs'
import {deliverText} from '../server/text-delivery.mjs'

test('editor schedules a confirmed version, resolves a withdrawal and exports a versioned report',async t=>{
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const {port}=socket.address();await new Promise(r=>socket.close(r))
  const password=randomUUID(),pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-social-')),user:'postgres',port,password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({connectionString:'postgres://postgres:'+password+'@127.0.0.1:'+port+'/postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  const httpSocket=createServer()
  await new Promise(resolve=>httpSocket.listen(0,'127.0.0.1',resolve))
  const httpPort=httpSocket.address().port
  await new Promise(resolve=>httpSocket.close(resolve))
  const service=spawn(process.execPath,['server/app.ts'],{stdio:['ignore','pipe','pipe'],env:{...process.env,
    DATABASE_URL:'postgres://postgres:'+password+'@127.0.0.1:'+port+'/postgres',PORT:String(httpPort),
    FILE_ROOT:await mkdtemp(join(tmpdir(),'cm-social-files-')),COOKIE_SECURE:'false'}})
  let logs=''
  service.stdout.on('data',data=>{logs=(logs+data).slice(-6000)})
  service.stderr.on('data',data=>{logs=(logs+data).slice(-6000)})
  try{
    let ready=false
    for(let i=0;i<200 && service.exitCode===null;i++){
      ready=await fetch('http://127.0.0.1:'+httpPort+'/api/health').then(r=>r.ok).catch(()=>false)
      if(ready)break
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert.ok(ready,logs)
  }finally{if(service.exitCode===null){const exited=once(service,'exit');service.kill();await exited}}
  const actor=randomUUID(),post=randomUUID(),token='mock'
  const user=async()=>({id:actor}),fail=(code,msg)=>{throw Object.assign(new Error(msg),{statusCode:code})}
  app.setErrorHandler((e,req,res)=>res.code(e.statusCode??(e instanceof z.ZodError?422:500)).send({error:e.message,cause:e.cause?.message}))
  registerDeliveryRoutes(app,db,user,fail)
  registerPlacementStatistics(app,db,user,fail)
  registerPlacementOperations(app,db,user,fail,{},()=>assert.fail('unexpected external operation'))
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'local','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin')",[actor])
  await pool.query("UPDATE channels SET external_id='-100456' WHERE id='parks-telegram'")
  const content={title:'Тест',body:'Текст',status:'ready',platforms:['telegram','vk'],placed:[],tag:'Природа'}
  await pool.query("INSERT INTO materials(id,org_id,title,body,planned_on,content) VALUES($1,'parks','Тест','Текст',current_date+10,$2)",[post,JSON.stringify(content)])
  await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,$2,$3)',[post,JSON.stringify(content),actor])
  await pool.query('UPDATE delivery_control SET paused=false')
  async function send(method,url,payload,status=200){
    const r=await app.inject({method,url,payload});assert.equal(r.statusCode,status,r.body);return r
  }
  const base='/api/posts/'+post
  await send('PUT','/api/organizations/parks/delivery-policy',{rubric:'Природа',grace:10,action:'review'})
  await send('POST',base+'/deliveries',{revision:1,channel:'parks-telegram',when:'at',at:'2020-01-01T10:00:00Z'})
  const cfg={channel:'parks-telegram',target:'-100456',token}
  await deliverText(db,'telegram',cfg,()=>assert.fail('expired delivery must never send'))
  assert.equal((await pool.query('SELECT state FROM channel_deliveries')).rows[0].state,'manual')
  await send('POST',base+'/deliveries',{revision:1,channel:'parks-telegram',when:'now'})
  const receipt={ok:true,result:{date:Math.floor(Date.now()/1000),message_id:12,chat:{id:-100456}}}
  const current=await deliverText(db,'telegram',cfg,async()=>Response.json(receipt))
  assert.equal(current?.state,'sent')
  const history=(await send('GET',base+'/deliveries')).json()
  assert.equal(history.find(j=>j.state==='sent').publication_url,'https://t.me/c/456/12')
  const response=history.find(j=>j.state==='sent').responses[0]
  assert.equal(response.method,'sendMessage');assert.equal(response.receipt.result.message_id,12)
  assert.equal(JSON.stringify(response).includes('secret'),false)
  const secret=randomUUID(),env={TELEGRAM_OBSERVATION_SECRET_PARKS:secret,TELEGRAM_TARGET_PARKS:'-100456'}
  const hook=Fastify();registerTelegramUpdates(hook,db,fail,env)
  t.after(()=>hook.close())
  const date=Math.floor(Date.now()/1000),common={chat:{id:-100456,type:'channel'},message_id:12,date}
  async function event(update_id,data){
    const r=await hook.inject({method:'POST',url:'/api/observations/telegram/parks',headers:{'x-telegram-bot-api-secret-token':secret},
      payload:{update_id,...data}})
    assert.equal(r.statusCode,200,r.body);return r.json()
  }
  assert.equal((await event(100,{channel_post:{...common,text:'Исходный'}})).linked,true)
  const edited={edited_channel_post:{...common,text:'Изменено в канале',edit_date:date}}
  await event(101,edited);assert.equal((await event(101,edited)).duplicate,true)
  assert.equal((await pool.query('SELECT original_text FROM publication_archive WHERE external_id=$1',['12'])).rows[0].original_text,'Изменено в канале')
  assert.equal((await pool.query("SELECT state FROM placement_operations WHERE kind='compare'")).rows[0].state,'different')
  const album=await pool.query("UPDATE channel_deliveries SET message_ids='[\"12\",\"13\"]' WHERE state='sent' RETURNING id")
  assert.equal(album.rowCount,1)
  await event(102,{message_reaction_count:{...common,reactions:[{total_count:7}]}})
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM placement_statistics')).rows[0].n,0)
  await event(103,{message_reaction_count:{...common,message_id:13,reactions:[{total_count:3}]}})
  assert.equal((await pool.query('SELECT metrics FROM placement_statistics')).rows[0].metrics.reactions,10)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM materials')).rows[0].n,1)
  const channelKey='telegram~'+randomUUID(),channelId='parks-additional',groupPost=randomUUID()
  const plan={...content,platforms:[channelKey,'vk'],channelSchedule:{[channelKey]:{date:'2030-01-02',time:'14:30'}},versions:{[channelKey]:'Версия второго канала'}}
  await pool.query("INSERT INTO channels(id,org_id,platform,external_id) VALUES($1,'parks',$2,'-100457')",[channelId,channelKey])
  await pool.query("INSERT INTO materials(id,org_id,title,content) VALUES($1,'parks','Группа',$2)",[groupPost,JSON.stringify(plan)])
  await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,$2,$3)',[groupPost,JSON.stringify(plan),actor])
  const gp='/api/posts/'+groupPost,gc={channel:channelId,target:'-100457',token}
  const scheduled=(await send('POST',gp+'/deliveries',{revision:1,channel:channelId})).json()
  const d=(await pool.query('SELECT dispatch_at FROM channel_deliveries WHERE id=$1',[scheduled.id])).rows[0]
  assert.equal(d.dispatch_at.toISOString(),'2030-01-02T11:30:00.000Z')
  const group={revision:1,channels:['parks-vk',channelId],at:'2020-01-01T10:00:00Z'}
  await send('POST',gp+'/delivery-group',group,409)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM channel_deliveries WHERE material_id=$1',[groupPost])).rows[0].n,1)
  await send('POST',gp+'/deliveries/'+scheduled.id+'/cancel',{})
  await send('PUT','/api/organizations/parks/delivery-policy',{rubric:'Природа',grace:20,action:'reschedule',delay:45})
  const grouped=(await send('POST',gp+'/delivery-group',group)).json()
  assert.equal(grouped.jobs.length,2)
  assert.deepEqual((await send('POST',gp+'/delivery-group',group)).json().jobs,grouped.jobs)
  await deliverText(db,'telegram',gc,()=>assert.fail('automatic reschedule must not send early'))
  const postponed=(await pool.query("SELECT dispatch_at,expires_at,attempts FROM channel_deliveries WHERE material_id=$1 AND channel_id=$2 AND state='queued'",[groupPost,channelId])).rows[0]
  assert.ok(postponed.dispatch_at>Date.now());assert.ok(postponed.expires_at>postponed.dispatch_at)
  assert.equal(postponed.attempts.at(-1).state,'rescheduled')
  await pool.query("UPDATE channel_deliveries SET dispatch_at=now()-interval '1 minute' WHERE material_id=$1 AND channel_id=$2 AND state='queued'",[groupPost,channelId])
  await deliverText(db,'telegram',gc,async(_url,{body})=>{
    assert.equal(JSON.parse(body).text,'Версия второго канала')
    return Response.json({ok:true,result:{date,message_id:12,chat:{id:-100457}}})
  })
  const archiveId=(await pool.query("SELECT id FROM publication_archive WHERE external_id='12'")).rows[0].id
  const asset=randomUUID()
  await pool.query("INSERT INTO assets(id,org_id,name,bytes) VALUES($1,'parks','archive.jpg',42)",[asset])
  await db.transaction(tx=>linkArchiveOriginals(tx,'parks-telegram',[{externalId:'12',assetIds:[asset]}]))
  assert.equal((await pool.query('SELECT asset_id FROM archive_media_assets WHERE archive_id=$1',[archiveId])).rows[0].asset_id,asset)
  const op={id:randomUUID(),channel:'parks-telegram',revision:1,kind:'withdraw',note:'Проверить отзыв'}
  assert.equal((await send('POST',base+'/placement-operations',op)).json().state,'manual')
  await send('POST',base+'/placement-operations/'+op.id+'/confirm',{note:'Отзыв подтверждён в канале',done:true})
  const correction={...op,id:randomUUID(),kind:'correction',note:'Исправленный текст'}
  const correctionId=(await send('POST',base+'/placement-operations',correction)).json().correctionId
  assert.ok(correctionId)
  assert.equal((await send('POST',base+'/placement-operations',correction)).json().correctionId,correctionId)
  const template='/api/organizations/parks/report-templates/ministry'
  await send('PUT',template,{version:0,title:'Для министерства',sections:['plan','audience']})
  await send('PUT',template,{version:0,title:'Устаревший шаблон',sections:[]},409)
  const ds=new Date().toISOString().slice(0,10),path='/api/analytics/statistics?start=2020-01-01&end='+ds+'&organization=parks&template=ministry&templateVersion=1&view='
  const report=(await send('GET',path+'groups')).json()
  assert.ok(report.plan.length);assert.ok(report.engagement.length>=1)
  assert.match((await send('GET',path+'summary-csv')).body,/Для министерства/)
  assert.equal((await send('GET','/api/organizations/parks/delivery-connections')).json().length>=3,true)
  const recovery=await pool.connect()
  try{
    const prepared=await restoredDeliveryCommand(recovery,'prepare'),rid=prepared.recoveryId
    const before=await restoredDeliveryCommand(recovery,'status')
    assert.equal(before.queueReviews.length,1)
    await assert.rejects(restoredDeliveryCommand(recovery,'reconcile',{id:rid,fingerprint:before.fingerprint,note:'Проверено'}),/неподтверждённым/)
    await restoredDeliveryCommand(recovery,'resolve-queue',{id:rid,delivery:before.queueReviews[0].id,outcome:'withhold',note:'Площадка не подтвердила отсутствие.'})
    const after=await restoredDeliveryCommand(recovery,'status');assert.equal(after.queueReviews.length,0);assert.notEqual(before.fingerprint,after.fingerprint)
    await restoredDeliveryCommand(recovery,'reconcile',{id:rid,fingerprint:after.fingerprint,note:'Очередь и внешние квитанции проверены.'})
    const released=await restoredDeliveryCommand(recovery,'release',{id:rid});assert.equal(released.paused,true)
  }finally{recovery.release()}

})
