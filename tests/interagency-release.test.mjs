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
import {drizzle} from 'drizzle-orm/node-postgres'
import {deliverText} from '../server/text-delivery.mjs'

async function localPort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('ручной и автоматический выпуск получателя соблюдают интервал и разрешённые площадки',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'interagency-release-'))
  const port=await localPort(),password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool)
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  const server=spawn(process.execPath,['server/app.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,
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
  assert.ok((await pool.query('SELECT 1 FROM schema_versions WHERE version=60')).rowCount)
  const source=randomUUID(),target=randomUUID(),event=randomUUID(),sender=randomUUID(),receiver=randomUUID(),token=randomUUID()
  const sourceVersion=3,targetVersion=2
  for(const [actor,org] of [[sender,'parks'],[receiver,'ministry']]){
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[actor,org,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,$2,'approver')",[actor,org])
  }
  await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),receiver])
  await pool.query("INSERT INTO editorial_events(id,title,created_by) VALUES($1,'Общий повод',$2)",[event,sender])
  // A pre-existing recipient snapshot contains VK, outside the transfer agreement.
  const allowed=['telegram','max'],sourcePost={title:'Официальное сообщение',body:'Проверенные сведения',status:'ready',platforms:['telegram'],placed:[]}
  const targetPost={...sourcePost,title:'Версия получателя',platforms:[...allowed,'vk']}
  for(const [id,org,revision,post,actor] of [[source,'parks',sourceVersion,sourcePost,sender],[target,'ministry',targetVersion,targetPost,receiver]]){
    await pool.query('INSERT INTO materials(id,org_id,title,body,revision,content,event_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,org,post.title,post.body,revision,post,event])
    await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,$2,$3,$4)',[id,revision,post,actor])
  }
  await pool.query(`INSERT INTO interagency_transfers(id,source_org,target_org,source_material_id,source_revision,event_id,snapshot,mode,interval_minutes,
    platforms,allowed_rubrics,instructions,status,offered_by,decided_by,decided_at,target_material_id)
    VALUES($1,'parks','ministry',$2,$3,$4,$5,'adapt',60,$6,ARRAY['Новости'],'','accepted',$7,$8,now(),$9)`,
    [randomUUID(),source,sourceVersion,event,sourcePost,allowed,sender,receiver,target])
  const config={telegram:{channel:'ministry-telegram',target:'-10099887001',token:'fixture'},vk:{channel:'ministry-vk',target:'-99887001',token:'fixture'}}
  await pool.query('UPDATE delivery_control SET paused=false')
  for(const channel of Object.values(config)){
    await pool.query('UPDATE channels SET external_id=$1 WHERE id=$2',[channel.target,channel.channel])
    await pool.query('INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,target) VALUES($1,$2,$3,$4,$5,$6)',
      [randomUUID(),target,targetVersion,channel.channel,receiver,channel.target])
  }
  const headers={cookie:'session='+token,'content-type':'application/json','x-editor-request':'1'}
  async function schedule(){
    const response=await fetch(url+'/api/posts',{headers})
    assert.equal(response.status,200)
    const posts=await response.json()
    assert.deepEqual(posts.map(row=>row.id),[target])
    const info=posts[0].transferSchedule
    assert.deepEqual(info.platforms,allowed)
    assert.equal(info.intervalMinutes,60)
    assert.equal(info.sourceRevision,sourceVersion)
    return info
  }
  async function confirm(channel,status,reason){
    const res=await fetch(url+'/api/posts/'+target+'/workflow',{method:'POST',headers,body:JSON.stringify({kind:'confirm',revision:targetVersion,channel})})
    const data=await res.json()
    assert.equal(res.status,status,JSON.stringify(data))
    if(reason)assert.match(data.error,reason)
    return data
  }
  const calls=[]
  const transport=async(endpoint,options)=>{
    calls.push({endpoint,body:JSON.parse(options.body)})
    return Response.json({ok:true,result:{chat:{id:Number(config.telegram.target)},message_id:123,date:Math.floor(Date.now()/1000)}})
  }
  assert.equal((await schedule()).releaseAt ?? null,null)
  await confirm('ministry-max',409,/исходной версии/)
  await deliverText(db,'telegram',config.telegram,transport)
  assert.equal(calls.length,0)

  await pool.query("INSERT INTO manual_placements(material_id,revision,channel_id,confirmed_by) VALUES($1,$2,'parks-telegram',$3)",[source,sourceVersion,sender])
  assert.ok(Date.parse((await schedule()).releaseAt)>Date.now())
  await confirm('ministry-max',409,/Интервал/)
  await deliverText(db,'telegram',config.telegram,transport)
  assert.equal(calls.length,0)

  await pool.query("UPDATE manual_placements SET confirmed_at=now()-interval '61 minutes' WHERE material_id=$1 AND revision=$2",[source,sourceVersion])
  assert.ok(Date.parse((await schedule()).releaseAt)<Date.now())
  await confirm('ministry-vk',409,/условиях передачи/)
  await deliverText(db,'vk',config.vk,transport)
  assert.equal(calls.length,0)
  assert.ok((await confirm('ministry-max',200)).placed.includes('ministry-max'))
  const result=await deliverText(db,'telegram',config.telegram,transport)
  assert.equal(result?.state,'sent')
  assert.equal(calls.length,1)
  assert.equal(calls[0].body.chat_id,config.telegram.target)
  assert.ok(calls[0].body.text.includes(targetPost.title))
  await deliverText(db,'telegram',config.telegram,transport)
  assert.equal(calls.length,1)
  const delivery=await pool.query('SELECT channel_id,state FROM channel_deliveries WHERE material_id=$1 ORDER BY channel_id',[target])
  assert.deepEqual(delivery.rows,[{channel_id:'ministry-telegram',state:'sent'},{channel_id:'ministry-vk',state:'queued'}])
})
