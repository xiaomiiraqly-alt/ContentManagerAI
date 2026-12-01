import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {createServer as createHttpServer} from 'node:http'
import {registerDeferredAiWorker} from '../server/deferred-editor-ai.mjs'

async function localPort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('бесплатная локальная модель вызывается через редактор, кеш и очередь после сброса квоты',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'free-ai-editor-'))
  const port=await localPort(),password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  // Only loopback endpoints are available to the isolated application, including on regressions.
  const networkGuard="import dns from 'node:dns/promises';import {syncBuiltinESMExports} from 'node:module';const lookup=dns.lookup.bind(dns);dns.lookup=(name,...args)=>{if(!['localhost','127.0.0.1','::1'].includes(name)){console.error('FORBIDDEN_FIXTURE_DNS');throw Error('offline fixture')}return lookup(name,...args)};syncBuiltinESMExports()"
  const preload='data:text/javascript,'+encodeURIComponent(networkGuard)
  const server=spawn(process.execPath,['--import',preload,'server/app.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,
    DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',HOST:'127.0.0.1',PORT:String(httpPort),
    FILE_ROOT:join(dir,'files'),BOOTSTRAP_KEY:randomUUID(),COOKIE_SECURE:'false'}})
  let log=''
  server.stderr.on('data',chunk=>{log=(log+chunk.toString()).slice(-4000)})
  t.after(async()=>{
    if(server.exitCode===null && server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await closePool();await pg.stop()
  })
  let ready=false
  for(let i=0;i<120 && !ready && server.exitCode===null;i++){
    try{ready=(await fetch(url+'/api/health')).ok}catch{}
    if(!ready)await delay(150)
  }
  assert.ok(ready,log.replaceAll(password,'***'))
  assert.ok((await pool.query('SELECT 1 FROM schema_versions WHERE version=65')).rowCount)
  const actor=randomUUID(),other=randomUUID(),token=randomUUID(),otherToken=randomUUID(),provider=randomUUID()
  for(const [id,org,cookie] of [[actor,'parks',token],[other,'ministry',otherToken]]){
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,org,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,$2,'admin')",[id,org])
    await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(cookie).digest('hex'),id])
  }
  async function api(path,method='GET',data,cookie=token){
    return fetch(url+'/api'+path,{method,headers:{cookie:'session='+cookie,'content-type':'application/json','x-editor-request':'1'},body:data?JSON.stringify(data):undefined})
  }
  let limited=false
  const calls=[]
  const model=createHttpServer(async(req,res)=>{
    const chunks=[]
    for await(const part of req)chunks.push(part)
    const request=JSON.parse(Buffer.concat(chunks).toString())
    const title=JSON.parse(request.messages[1].content).title
    calls.push({path:req.url,name:request.model,title,authorization:req.headers.authorization})
    res.setHeader('content-type','application/json')
    if(limited){res.statusCode=429;res.end('{}');return}
    const result={body:'Текст «'+title+'»',versions:{vk:'Версия VK «'+title+'»'},hashtags:['#Наблюдения']}
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}],usage:{total_tokens:12}}))
  })
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>{model.closeAllConnections();model.close(resolve)}))
  const base='/organizations/parks/free-ai-providers'
  const config={revision:0,name:'Локальный имитатор',kind:'ollama',baseUrl:'http://127.0.0.1:'+model.address().port+'/v1',
    local:true,enabled:true,freeConfirmed:true,keyAlias:'',requestLimit:2,windowSeconds:3600,
    routes:[{operation:'generate',model:'test-local',priority:1,allowExternal:false,freeConfirmed:true}]}
  const saved=await api(base+'/'+provider,'PUT',config)
  assert.equal(saved.status,200,await saved.clone().text())
  const registry=await (await api(base)).json()
  assert.equal(registry.freeOnly,true)
  assert.equal(registry.providers[0].id,provider)
  assert.equal((await api(base,'GET',undefined,otherToken)).status,403)
  const generation=title=>({title,action:'generate',organization:'parks',category:'Новости',body:'Наблюдение',channels:['vk']})
  const generate=title=>api('/editor-ai','POST',generation(title))
  assert.equal((await api('/editor-ai','POST',generation('Чужой запрос'),otherToken)).status,403)
  const publicId=randomUUID()
  const external={...config,name:'Внешний тестовый маршрут',kind:'groq',baseUrl:'https://api.groq.com/openai/v1',local:false,
    routes:[{operation:'adapt',model:'test-free',priority:10,allowExternal:true,freeConfirmed:true}]}
  const installed=await api(base+'/'+publicId,'PUT',external)
  assert.equal(installed.status,200,await installed.clone().text())
  for(const policy of [{},{allowExternal:true,evidence:[{date:'2026-03-05',excerpt:'Закрытый источник'}]}]){
    const refused=await api('/editor-ai','POST',{...generation('Защищённая тема'),action:'adapt',...policy})
    assert.equal(refused.status,403,await refused.clone().text())
  }
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM free_ai_reservations WHERE provider_id=$1',[publicId])).rows[0].n,0)
  assert.ok(!log.includes('FORBIDDEN_FIXTURE_DNS'))
  const first=await generate('Первая тема')
  assert.equal(first.status,200,await first.clone().text())
  const answer=await first.json()
  assert.equal(answer.body,'Текст «Первая тема»')
  assert.deepEqual(await (await generate('Первая тема')).json(),answer)
  assert.deepEqual(calls,[{path:'/v1/chat/completions',title:'Первая тема',name:'test-local',authorization:undefined}])
  limited=true
  const second=await generate('Вторая тема')
  assert.equal(second.status,202,await second.clone().text())
  assert.equal(calls.length,2)
  const job=(await second.json()).id
  const third=await generate('Третья тема')
  assert.equal(third.status,202,await third.clone().text())
  assert.equal(calls.length,2)
  const thirdId=(await third.json()).id
  assert.notEqual(job,thirdId)
  assert.equal((await (await generate('Вторая тема')).json()).id,job)
  const path='/organizations/parks/deferred-ai/'+job
  assert.equal((await (await api(path)).json()).state,'waiting')
  assert.equal((await api(path,'GET',undefined,otherToken)).status,403)
  let worker
  await registerDeferredAiWorker({async createQueue(){},async work(_queue,fn){worker=fn},async schedule(){}},pool)
  await pool.query("UPDATE deferred_editor_ai SET next_at=now()-interval '1 minute' WHERE id=$1",[job])
  assert.equal(await worker(),true)
  assert.equal((await (await api(path)).json()).state,'waiting')
  assert.equal(calls.length,2)
  limited=false
  await pool.query('UPDATE free_ai_providers SET cooldown_until=NULL WHERE id=$1',[provider])
  await pool.query("UPDATE free_ai_reservations SET reserved_at=now()-interval '2 hours' WHERE provider_id=$1",[provider])
  await pool.query("UPDATE deferred_editor_ai SET next_at=now()-interval '1 minute' WHERE id=$1",[job])
  assert.equal(await worker(),true)
  const complete=await (await api(path)).json()
  assert.equal(complete.state,'done')
  assert.equal(complete.result.body,'Текст «Вторая тема»')
  const afterQueue=await generate('Вторая тема')
  assert.equal(afterQueue.status,200,await afterQueue.clone().text())
  assert.deepEqual(await afterQueue.json(),complete.result)
  assert.equal(calls.length,3)
  assert.equal((await (await api('/organizations/parks/deferred-ai/'+thirdId)).json()).state,'waiting')
  let fallbackCalls=0
  const backup=createHttpServer(async(req,res)=>{
    const chunks=[]
    for await(const part of req)chunks.push(part)
    const request=JSON.parse(Buffer.concat(chunks).toString())
    assert.equal(request.model,'test-backup')
    fallbackCalls++
    res.setHeader('content-type','application/json')
    const result={body:'Резервный текст',versions:{vk:'Резервный VK'},hashtags:[]}
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}],usage:{total_tokens:6}}))
  })
  await new Promise(resolve=>backup.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>{backup.closeAllConnections();backup.close(resolve)}))
  const backupConfig={...config,name:'Резервная локальная модель',kind:'llama.cpp',baseUrl:'http://127.0.0.1:'+backup.address().port+'/v1',
    routes:[{...config.routes[0],model:'test-backup',priority:20}]}
  const fallbackSaved=await api(base+'/'+randomUUID(),'PUT',backupConfig)
  assert.equal(fallbackSaved.status,200,await fallbackSaved.clone().text())
  limited=true
  const fallback=await generate('Новая тема для резерва')
  assert.equal(fallback.status,200,await fallback.clone().text())
  assert.equal((await fallback.json()).body,'Резервный текст')
  assert.equal(calls.length,4)
  assert.equal(fallbackCalls,1)
  assert.ok(!log.includes('FORBIDDEN_FIXTURE_DNS'))
})
