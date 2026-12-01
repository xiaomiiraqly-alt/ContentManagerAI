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
import {runProcessPass} from '../server/process-worker.mjs'
import {registerProcessBatches} from '../server/process-batches.mjs'

test('пакетная подготовка сохраняет исходники, соблюдает права и повторяет только ошибки',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-batches-')),user:'postgres',port,password,
    persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','009','053','054','055','074']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actors={}
  for(const role of ['editor','viewer','outsider']){
    const id=randomUUID()
    actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'test'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,role==='outsider'?'ministry':'parks',role==='outsider'?'admin':role])
  }
  registerProcessBatches(app,drizzle(pool),async req=>({id:actors[req.headers['x-fixture-role']]}),(statusCode,message)=>{
    throw Object.assign(new Error(message),{statusCode})
  })
  const blueprint={name:'Редакторский пакет',steps:[
    {id:'review',kind:'approval',label:'Проверить',needs:[],template:'{{input}}'},
    {id:'text',kind:'model',label:'Подготовить',needs:[],template:'{{input}}',model:'local',promptVersion:'v1'}
  ]}
  const def=randomUUID(),first=randomUUID(),second=randomUUID(),foreign=randomUUID()
  await pool.query("INSERT INTO editorial_processes(id,org_id,blueprint) VALUES($1,'parks',$2)",[def,blueprint])
  const source={id:randomUUID(),url:'https://example.test/park',date:'2025-03-01',excerpt:'Сведения учреждения'}
  const fact={id:randomUUID(),claim:'Проверенный факт',sourceId:source.id,verified:true}
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks','Согласованный текст','Не изменять',$2),($3,'parks','Ручной черновик','Мой текст',$4),($5,'ministry','Чужая карточка','',$4)",
    [first,{status:'ready',facts:[fact],sources:[source]},second,{status:'draft'},foreign])
  const orgPath='/api/organizations/parks/process-batches'
  async function req(method,path='',payload,status=200,role='editor'){
    const result=await app.inject({method,url:orgPath+path,headers:{'x-fixture-role':role},payload})
    assert.equal(result.statusCode,status,result.body)
    return result.json()
  }
  const list=()=>req('GET','','',200,'viewer')
  const batch={id:randomUUID(),definitionId:def,definitionRevision:1,name:'Подготовка',tokenLimit:0,
    materials:[{id:first,revision:1},{id:second,revision:1}]}
  await req('GET','',undefined,403,'outsider')
  await req('POST','',batch,403,'viewer')
  await req('POST','',{...batch,materials:[batch.materials[0],batch.materials[0]]},422)
  await req('POST','',{...batch,materials:[batch.materials[0],{id:foreign,revision:1}]},409)
  await req('POST','',{...batch,materials:[batch.materials[0],{id:second,revision:2}]},409)
  await pool.query('UPDATE process_worker_control SET paused=true')
  await req('POST','',batch,409)
  await pool.query('UPDATE process_worker_control SET paused=false')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM editorial_process_runs')).rows[0].n,0)
  assert.equal((await list()).batches.length,0)
  const [created,repeat]=await Promise.all([req('POST','',batch),req('POST','',batch)])
  assert.deepEqual(created,repeat)
  await req('POST','',{...batch,tokenLimit:null},409)
  await pool.query("UPDATE materials SET title='Исправленный вручную текст',revision=2 WHERE id=$1",[first])
  await pool.query("UPDATE editorial_processes SET revision=2,blueprint=jsonb_set(blueprint,'{name}','\"Новый сценарий\"'::jsonb) WHERE id=$1",[def])
  assert.deepEqual(await req('POST','',batch),created)
  const [entry]=(await list()).batches
  assert.deepEqual(entry.items.map(row=>row.materialId),[first,second])
  assert.deepEqual(entry.items.map(row=>row.title),['Согласованный текст','Ручной черновик'])
  assert.deepEqual(entry.items.map(row=>row.sourceRevision),[1,1])
  assert.equal(entry.tokenLimit,0)
  const [run1,run2]=entry.items.map(row=>row.runId)
  const run=(await pool.query('SELECT * FROM editorial_process_runs WHERE id=$1',[run1])).rows[0]
  assert.deepEqual(run.blueprint,blueprint)
  assert.deepEqual(run.source_snapshot.facts,[fact])
  assert.deepEqual(JSON.parse(run.input).sources,[source])
  assert.equal(JSON.parse(run.input).body,'Не изменять')
  await pool.query(`INSERT INTO ai_operations(id,org_id,actor_id,action,tokens,process_run_id,process_step_id)
    VALUES($1,'parks',$2,'process-step',17,$3,'text'),($4,'parks',$2,'process-step',NULL,$3,'text'),
    ($5,'parks',$2,'process-step',0,$6,'text'),($7,'parks',$2,'другая операция',300,NULL,NULL)`,
    [randomUUID(),actors.editor,run1,randomUUID(),randomUUID(),run2,randomUUID()])
  const withUsage=(await list()).batches[0].items
  assert.deepEqual(withUsage.map(row=>[row.tokens,row.unknownUsage]),[[17,1],[0,0]])

  const path='/'+batch.id
  await pool.query('UPDATE editorial_process_runs SET paused=true WHERE id=$1',[run2])
  const pause=await req('POST',path,{action:'pause',revision:1})
  assert.deepEqual(await req('POST',path,{action:'pause',revision:1}),pause)
  assert.equal((await list()).batches[0].paused,true)
  const noWork=async()=>{assert.fail('Во время паузы воркер запустил модель')}
  assert.deepEqual(await runProcessPass(pool,noWork),{done:0,deferred:0,failed:0,discarded:0})
  assert.equal((await list()).batches[0].items[0].state.text.status,'queued')
  await req('POST',path,{action:'retry',revision:2},409)
  await req('POST',path,{action:'resume',revision:2},403,'viewer')
  const resume=await req('POST',path,{action:'resume',revision:2})
  assert.deepEqual(await req('POST',path,{action:'resume',revision:2}),resume)
  const resumed=(await list()).batches[0]
  assert.equal(resumed.paused,false)
  assert.deepEqual(resumed.items.map(item=>item.paused),[false,true])
  await req('POST',path,{action:'retry',revision:3},409)
  const completed={status:'done',result:'Проверено',approvedBy:actors.editor}
  await pool.query("UPDATE editorial_process_runs SET state=state||$2::jsonb WHERE id=$1",[run1,{text:{status:'failed',error:'Тестовая ошибка'},review:completed}])
  const retried=await req('POST',path,{action:'retry',revision:3})
  assert.deepEqual(await req('POST',path,{action:'retry',revision:3}),retried)
  const [updated,unchanged]=(await list()).batches[0].items
  assert.equal(updated.state.text.status,'queued')
  assert.deepEqual(updated.state.review,completed)
  assert.deepEqual(unchanged.state,entry.items[1].state)
  await req('POST',path,{action:'cancel',revision:1},409)
  await req('POST',path,{action:'cancel',revision:4},403,'viewer')
  await pool.query("UPDATE editorial_process_runs SET state=jsonb_set(state,'{text}',(state->'text')||$2::jsonb) WHERE id=$1",
    [run1,{status:'running',leaseToken:randomUUID(),leaseUntil:new Date(Date.now()+60000).toISOString()}])
  const cancelled=await req('POST',path,{action:'cancel',revision:4})
  assert.deepEqual(await req('POST',path,{action:'cancel',revision:4}),cancelled)
  assert.deepEqual(await req('POST',path,{action:'cancel',revision:5}),cancelled)
  await req('POST',path,{action:'retry',revision:5},409)
  const final=(await list()).batches[0]
  assert.equal(final.cancelled,true)
  assert.ok(final.items.every(item=>item.paused))
  assert.equal(final.items[0].state.text.leaseToken,undefined)
  const followup={...batch,id:randomUUID(),definitionRevision:2,materials:[{id:first,revision:2},{id:second,revision:1}]}
  await req('POST','',followup)
  const started=Promise.withResolvers(),response=Promise.withResolvers()
  const running=runProcessPass(pool,async job=>{
    started.resolve(job.runId)
    return response.promise
  },{maxSteps:1})
  const activeRun=await Promise.race([started.promise,running.then(()=>{throw Error('Этап не начался')})])
  await req('POST','/'+followup.id,{action:'pause',revision:1})
  response.resolve({status:200,text:'Сохранить результат'})
  assert.equal((await running).done,1)
  const paused=(await list()).batches.find(row=>row.id===followup.id)
  assert.equal(paused.items.find(item=>item.runId===activeRun).state.text.result,'Сохранить результат')
  const waiting=paused.items.find(item=>item.runId!==activeRun)
  assert.equal(waiting.state.text.status,'queued')
  await req('POST','/'+followup.id,{action:'resume',revision:2})
  const executed=[]
  const finished=await runProcessPass(pool,async job=>{
    executed.push(job.runId)
    return {status:200,text:'Продолжено'}
  })
  assert.equal(finished.done,1)
  assert.deepEqual(executed,[waiting.runId])
  const originals=(await pool.query('SELECT title,body,content FROM materials WHERE id=$1',[first])).rows[0]
  assert.deepEqual(originals,{title:'Исправленный вручную текст',body:'Не изменять',content:{status:'ready',facts:[fact],sources:[source]}})
})
