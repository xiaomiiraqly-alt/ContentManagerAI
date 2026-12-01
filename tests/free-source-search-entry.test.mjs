import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer,Socket} from 'node:net'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {createServer as createHttpServer} from 'node:http'
import {runDeferredEditorAi} from '../server/deferred-editor-ai.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'

function restrictSockets(connect,report){
  return function(...args){
    const first=Array.isArray(args[0])?args[0][0]:args[0]
    const host=typeof first==='object'?first?.host:typeof args[1]==='string'?args[1]:undefined
    if(host&&!['localhost','127.0.0.1','::1'].includes(host)){
      report(host)
      throw Error('offline fixture')
    }
    return connect.apply(this,args)
  }
}

async function localPort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('поиск через приложение проверяет согласие, доступ, очередь и повторное получение результата',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'source-search-entry-'))
  const port=await localPort(),password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  // Only loopback endpoints are available to the isolated application, including on regressions.
  const networkGuard="import dns from 'node:dns/promises';import {syncBuiltinESMExports} from 'node:module';const lookup=dns.lookup.bind(dns);dns.lookup=(name,...args)=>{if(!['localhost','127.0.0.1','::1'].includes(name)){console.error('FORBIDDEN_FIXTURE_DNS');throw Error('offline fixture')}return lookup(name,...args)};syncBuiltinESMExports()"
  const socketGuard="import {Socket} from 'node:net';Socket.prototype.connect=("+restrictSockets.toString()+")(Socket.prototype.connect,()=>console.error('FORBIDDEN_FIXTURE_SOCKET'))"
  const preload='data:text/javascript,'+encodeURIComponent(networkGuard+';'+socketGuard)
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
  const calls=[]
  const search=createHttpServer((req,res)=>{
    const target=new URL(req.url,'http://localhost')
    calls.push({path:target.pathname,query:Object.fromEntries(target.searchParams),method:req.method,auth:req.headers.authorization})
    res.setHeader('content-type','application/json')
    if(target.searchParams.get('categories')==='images'){
      res.end(JSON.stringify({results:[{title:target.searchParams.get('q'),url:'https://news.example.org/photo',img_src:'https://media.example.org/image.jpg',author:'Ирина',license:'CC BY'}]}))
      return
    }
    res.end(JSON.stringify({results:[{title:target.searchParams.get('q'),url:'https://news.example.org/report',content:'Фрагмент',publishedDate:'2026-03-20'}]}))
  })
  await new Promise(resolve=>search.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>{search.closeAllConnections();search.close(resolve)}))
  const org='/organizations/parks',queue=org+'/deferred-ai'
  const config={revision:0,name:'Локальный поиск',kind:'searxng',local:true,enabled:true,freeConfirmed:true,keyAlias:'',
    baseUrl:'http://127.0.0.1:'+search.address().port,requestLimit:1,windowSeconds:3600,
    routes:[{operation:'search',model:'searxng',priority:0,allowExternal:true,freeConfirmed:true}]}
  const installed=await api(org+'/free-ai-providers/'+provider,'PUT',config)
  assert.equal(installed.status,200,await installed.clone().text())
  const find=(query,allowExternal=true,cookie=token)=>api(org+'/source-search','POST',{query,allowExternal},cookie)
  assert.equal((await find('Без согласия',false)).status,403)
  assert.equal((await find('Чужая организация',true,otherToken)).status,403)
  assert.equal(calls.length,0)
  const expected=query=>({provider:config.name,results:[{title:query,url:'https://news.example.org/report',excerpt:'Фрагмент',date:'2026-03-20'}]})
  const first='Заповедники ХО',second='Редкие растения'
  const firstReply=await find(first)
  assert.equal(firstReply.status,200,await firstReply.clone().text())
  assert.deepEqual(await firstReply.json(),expected(first))
  assert.deepEqual(await (await find(first)).json(),expected(first))
  const queued=await find(second)
  assert.equal(queued.status,202,await queued.clone().text())
  const {id}=await queued.json()
  assert.equal((await (await find(second)).json()).id,id)
  assert.equal(calls.length,1)
  await pool.query("INSERT INTO deferred_editor_ai(id,org_id,actor_id,request_hash,payload,state) VALUES($1,'parks',$2,'other-fixture',$3,'cancelled')",
    [randomUUID(),actor,JSON.stringify({action:'adapt',title:'Другая операция'})])
  const jobs=await (await api(queue+'?action=search')).json()
  assert.deepEqual(jobs.map(j=>[j.id,j.action,j.title,j.state]),[[id,'search',second,'waiting']])
  assert.equal((await api(queue+'/'+id,'GET',undefined,otherToken)).status,403)
  assert.equal(await runDeferredEditorAi(drizzle(pool)),false)
  await pool.query("UPDATE free_ai_reservations SET reserved_at=now()-interval '2 hours' WHERE provider_id=$1",[provider])
  await pool.query("UPDATE deferred_editor_ai SET next_at=now()-interval '1 minute' WHERE id=$1",[id])
  assert.equal(await runDeferredEditorAi(drizzle(pool)),true)
  const job=await (await api(queue+'/'+id)).json()
  assert.equal(job.state,'done')
  assert.deepEqual(job.result,expected(second))
  const cacheReply=await find(second)
  assert.equal(cacheReply.status,200)
  assert.deepEqual(await cacheReply.json(),job.result)
  assert.equal((await find(second,false)).status,403)
  await pool.query('UPDATE users SET disabled=true WHERE id=$1',[actor])
  assert.ok([401,403].includes((await find(second)).status))

  assert.ok(!log.includes('FORBIDDEN_FIXTURE_DNS'))
})
