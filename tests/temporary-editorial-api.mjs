import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
const freePort=async()=>{const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));return port}
export async function temporaryEditorialApi(t,environment={}){
  const dir=await mkdtemp(join(tmpdir(),'editorial-release-')),port=await freePort(),apiPort=await freePort(),password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:true,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const root=join(dir,'files'),url='http://127.0.0.1:'+apiPort
  const server=spawn(process.execPath,['server/app.ts'],{stdio:['ignore','ignore','pipe'],env:{...process.env,...environment,DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',HOST:'127.0.0.1',PORT:String(apiPort),FILE_ROOT:root,COOKIE_SECURE:'false',BOOTSTRAP_KEY:randomUUID()}})
  let log='';server.stderr.on('data',d=>log=(log+d).slice(-2000))
  t.after(async()=>{
    if(server.exitCode===null&&server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await closePool()
    await pg.stop()
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200})
  })
  let ready=false
  for(let n=0;n<150&&!ready&&server.exitCode===null;n++){try{ready=(await fetch(url+'/api/health')).ok}catch{}if(!ready)await delay(100)}
  assert.ok(ready,log)
  const actor=randomUUID(),cookie=randomUUID(),org='parks',prefix='/organizations/'+org
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'owner','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,$2,'admin')",[actor,org])
  await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(cookie).digest('hex'),actor])
  const request=async(path,method,payload,status=200)=>{
    const resp=await fetch(url+'/api'+path,{method:method||'GET',headers:{cookie:'session='+cookie,'content-type':'application/json','x-editor-request':'1'},...(payload?{body:JSON.stringify(payload)}:{})})
    const data=await resp.json();assert.equal(resp.status,status,JSON.stringify(data));return data
  }
  return {request,actor,pool,org,prefix,root,url,cookie}
}
