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
import {registerAutonomousPlans,registerAutonomousWorker} from '../server/autonomous-plans.mjs'

test('правило учитывает реальные даты и пропускает защищённые материалы',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'autoplan-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'}),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','002','012','020','027','028','029','050','054','056']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actor=randomUUID(),other=randomUUID()
  await pool.query("INSERT INTO users (id,login,hash) VALUES ($1,'admin','fixture'),($2,'other','fixture')",[actor,other])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin'),($2,'ministry','admin')",[actor,other])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerAutonomousPlans(app,drizzle(pool),async req=>({id:req.headers.actor}),fail)
  const url='/api/organizations/parks/autonomous-plan'
  function request(method,path=url,payload,identity=actor){return app.inject({method,url:path,headers:{actor:identity},payload})}
  const defaults=(await request('GET')).json()
  assert.equal(defaults.rule.enabled,false)
  const spec={...defaults.rule,enabled:true,horizonDays:2,dailyTarget:2}
  assert.equal((await request('PUT',url,spec,other)).statusCode,403)
  assert.equal((await request('PUT',url,spec)).json().rule.revision,1)
  assert.equal((await request('PUT',url,spec)).statusCode,409)
  const day=(await pool.query("SELECT (now() AT TIME ZONE 'Europe/Moscow')::date::text AS day")).rows[0].day
  async function material(org,values={},date=null){
    const id=randomUUID(),content={status:'draft',body:'Ручной текст',...values}
    await pool.query('INSERT INTO materials(id,org_id,title,body,planned_on,content) VALUES ($1,$2,$3,$4,$5,$6)',[id,org,'Тема',content.body,date,content])
    return id
  }
  const fixed=await material('parks',{date:day,platform:'max',planningLocked:true},day)
  await pool.query("INSERT INTO planning_reserves(org_id,platform,day) VALUES('parks','vk',$1)",[day])
  const reserved=await material('parks',{platforms:['telegram','vk'],eventDate:day})
  const protectedSlot=await material('parks',{platform:'max',eventDate:day})
  const clean=await material('parks')
  const locked=await material('parks',{planningLocked:true})
  const approved=await material('parks')
  await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,$2,$3)',[approved,{},actor])
  const foreign=await material('ministry'),conflict=await material('parks',{sourceConflict:'Требуется сверка'})
  const concurrent=await material('parks')
  const observe=(await request('POST',url+'/run',{})).json()
  assert.deepEqual(observe.days.map(d=>[d.planned,d.assigned,d.remaining]),[[1,0,1],[0,0,2]])
  await request('PUT',url,{...spec,revision:1,action:'schedule-drafts'})
  await pool.query('UPDATE process_worker_control SET paused=true')
  assert.equal((await request('POST',url+'/run',{})).json().status,'skipped')
  await pool.query('UPDATE process_worker_control SET paused=false')
  const editor=await pool.connect()
  try{
    await editor.query('BEGIN')
    await editor.query("UPDATE materials SET title='Изменённый вручную',revision=revision+1 WHERE id=$1",[concurrent])
    const run=(await request('POST',url+'/run',{})).json()
    assert.deepEqual(run.days.map(d=>[d.planned,d.assigned,d.remaining]),[[1,1,0],[0,0,2]])
    assert.deepEqual(run.days[0].materials,[clean])
    await editor.query('COMMIT')
  }finally{editor.release()}
  const state=(await pool.query('SELECT id,title,revision,planned_on::text AS date,content FROM materials')).rows
  for(const id of [locked,approved,foreign,conflict,concurrent,reserved,protectedSlot]){
    assert.equal(state.find(row=>row.id===id).date,null)
  }
  assert.equal(state.find(row=>row.id===fixed).revision,1)
  assert.equal(state.find(row=>row.id===clean).content.body,'Ручной текст')
  assert.equal(state.find(row=>row.id===concurrent).title,'Изменённый вручную')
  let worker
  await registerAutonomousWorker({async createQueue(){},async work(_name,_opts,fn){worker=fn},async schedule(){}},pool)
  await worker()
  assert.equal((await request('GET')).json().runs.length,3)
  await pool.query("UPDATE memberships SET role='editor' WHERE user_id=$1",[actor])
  await pool.query("UPDATE autonomous_plan_rules SET last_run_at=now()-interval '10 days'")
  await worker()
  const last=(await request('GET')).json().runs[0]
  assert.equal(last.trigger,'timer')
  assert.equal(last.status,'skipped')
  assert.match(last.reason,/прав/)
  assert.equal((await request('POST',url+'/run',{})).statusCode,403)
})
