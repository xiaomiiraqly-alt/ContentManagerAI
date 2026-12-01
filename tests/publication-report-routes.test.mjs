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
  assert.ok(report.plan.length);assert.equal(report.engagement.length,1)
  assert.match((await send('GET',path+'summary-csv')).body,/Для министерства/)
  assert.equal((await send('GET','/api/organizations/parks/delivery-connections')).json().length>=3,true)
})
