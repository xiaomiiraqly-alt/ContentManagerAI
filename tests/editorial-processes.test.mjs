import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerEditorialProcesses} from '../server/editorial-processes.mjs'

test('запуск закрепляет версию шаблона, продолжает независимую ветвь и принимает только одно согласование',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'editorial-processes-')),
    port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','053']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actors={}
  for(const role of ['editor','approver','viewer','outsider']){
    const id=randomUUID()
    actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    const org=role==='outsider'?'ministry':'parks'
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,org,role==='outsider'?'admin':role])
  }

  function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
  registerEditorialProcesses(app,drizzle(pool),async req=>({id:actors[req.headers['x-fixture-role']]}),fail)
  const base='/api/organizations/parks/processes'
  function request(method,path,role,payload){
    return app.inject({method,url:base+path,headers:{'x-fixture-role':role},payload})
  }
  async function check(method,path,role,status,payload){
    const res=await request(method,path,role,payload)
    assert.equal(res.statusCode,status,res.body)
    return res.json()
  }
  const step=(id,kind,needs,template)=>({id,label:id,kind,needs,template})
  const blueprint={name:'Редакционный процесс',steps:[
    step('proof','approval',['source'],'Проверить {{source}}'),
    step('after','template',['proof'],'Согласовано: {{proof}}'),
    step('other','template',[],'Независимый результат'),
    step('source','input',[],'')
  ]}
  const def={id:randomUUID(),revision:0,blueprint}
  await check('GET','','outsider',403)
  await check('POST','','viewer',403,def)
  assert.deepEqual(await check('POST','','editor',200,def),{id:def.id,revision:1})
  assert.deepEqual(await check('POST','','editor',200,def),{id:def.id,revision:1})
  const run={id:randomUUID(),definitionId:def.id,revision:1,input:'План публикаций'}
  const started=await Promise.all([request('POST','/runs','editor',run),request('POST','/runs','editor',run)])
  for(const response of started){assert.equal(response.statusCode,200,response.body);assert.deepEqual(response.json(),{id:run.id})}
  await check('POST','/runs','editor',409,{...run,input:'Другой вход'})
  const revised={...def,revision:1,blueprint:{...blueprint,name:'Новая редакция',steps:blueprint.steps.map(s=>
    s.id==='after'?{...s,template:'Новая редакция: {{proof}}'}:s)}}
  await check('POST','','editor',200,revised)
  await check('POST','','editor',200,revised)
  await check('POST','','editor',409,{...revised,blueprint:{...blueprint,name:'Устаревшая правка'}})
  await check('POST','/runs','editor',409,{...run,id:randomUUID()})
  await check('POST','/runs','editor',200,run)
  const list=()=>check('GET','','viewer',200)
  const {definitions,runs}=await list()
  assert.equal(definitions.length,1);assert.equal(runs.length,1)
  assert.deepEqual(definitions[0].blueprint,revised.blueprint)
  assert.deepEqual(runs[0].blueprint,blueprint)
  assert.equal(runs[0].definition_revision,1)
  assert.equal(runs[0].state.proof.status,'waiting')
  assert.equal(runs[0].state.after.status,'pending')
  assert.deepEqual(runs[0].state.other,{status:'done',result:'Независимый результат'})

  const path='/runs/'+run.id
  const approval={revision:1,action:'approve',step:'proof',result:'Первая правка'}
  for(const role of ['viewer','outsider','editor'])await check('POST',path,role,403,approval)
  await check('POST',path,'editor',200,{action:'pause',revision:1})
  await check('POST',path,'approver',409,{...approval,revision:2})
  assert.equal((await list()).runs[0].paused,true)
  await check('POST',path,'editor',200,{action:'resume',revision:2})
  const choices=['Итог А','Итог Б']
  const responses=await Promise.all(choices.map(result=>request('POST',path,'approver',{...approval,revision:3,result})))
  assert.deepEqual(responses.map(r=>r.statusCode).sort(),[200,409])
  const winner=choices[responses.findIndex(r=>r.statusCode===200)]
  const {runs:[finished]}=await list()
  assert.equal(finished.revision,4)
  assert.equal(finished.state.proof.approvedBy,actors.approver)
  assert.ok(Number.isFinite(Date.parse(finished.state.proof.approvedAt)))
  assert.equal(finished.state.proof.result,winner)
  assert.deepEqual(finished.state.after,{status:'done',result:'Согласовано: '+winner})
  assert.deepEqual(finished.state.other,runs[0].state.other)
  await check('POST',path,'approver',409,{...approval,revision:4})
  const change={action:'change-input',revision:4,input:'Обновлённые факты'}
  await check('POST',path,'viewer',403,change)
  await check('POST',path,'editor',200,change)
  const {runs:[changed]}=await list()
  assert.equal(changed.input,change.input)
  assert.equal(changed.revision,5)
  assert.deepEqual(changed.state.other,finished.state.other)
  assert.deepEqual(changed.state.proof,{status:'waiting',result:'Проверить '+change.input})
  assert.equal(changed.state.after.status,'pending')
  assert.equal(changed.revisions.length,1)
  const [history]=changed.revisions
  assert.equal(history.input,run.input)
  assert.equal(history.revision,4)
  assert.deepEqual(history.steps.proof,finished.state.proof)
  assert.deepEqual(history.steps.after,finished.state.after)
  assert.equal(Object.hasOwn(history.steps,'other'),false)
  await check('POST',path,'editor',200,{...change,revision:5})
  assert.equal((await list()).runs[0].revision,5)
  await check('POST','/runs','editor',200,run)
  await check('POST','/runs','editor',409,{...run,input:change.input})
  await check('POST',path,'approver',200,{...approval,revision:5,result:'Перепроверено'})
  const {runs:[checkedAgain]}=await list()
  assert.equal(checkedAgain.state.after.result,'Согласовано: Перепроверено')
  assert.deepEqual(checkedAgain.revisions,changed.revisions)

  await t.test('история сохраняет микросекунды и порядок UUID при просмотре ранних запусков',async()=>{
    await pool.query(`INSERT INTO editorial_process_runs
      (id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,created_at)
      SELECT gen_random_uuid(),org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,
        timestamptz '2040-06-02 12:00:00.123455Z'+CASE WHEN i<=6 THEN interval '2 microseconds'
          WHEN i<=58 THEN interval '1 microsecond' ELSE interval '0 seconds' END
      FROM editorial_process_runs CROSS JOIN generate_series(1,104) AS i WHERE id=$1`,[run.id])
    const expected=(await pool.query('SELECT id FROM editorial_process_runs WHERE org_id=$1 ORDER BY created_at DESC,id',['parks'])).rows.map(item=>item.id)
    const pageOne=await list()
    assert.equal(pageOne.runs.length,50)
    assert.match(pageOne.nextCursor,/\.123456Z,/)
    await pool.query(`INSERT INTO editorial_process_runs (id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,created_at)
      SELECT gen_random_uuid(),org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,'2040-06-03'
      FROM editorial_process_runs WHERE id=$1`,[run.id])
    const next=cursor=>'?'+new URLSearchParams({before:cursor})
    const pageTwo=await check('GET',next(pageOne.nextCursor),'viewer',200)
    assert.equal(pageTwo.runs.length,50)
    assert.match(pageTwo.nextCursor,/\.123455Z,/)
    const pageThree=await check('GET',next(pageTwo.nextCursor),'viewer',200)
    assert.equal(pageThree.runs.length,5)
    assert.equal(pageThree.nextCursor,null)
    assert.deepEqual([...pageOne.runs,...pageTwo.runs,...pageThree.runs].map(item=>item.id),expected)
    await check('GET',next(pageOne.nextCursor),'outsider',403)
    await check('GET',next('bad'),'viewer',422)
    const watched='?'+new URLSearchParams({watch:[pageTwo.runs[0].id,run.id].join(',')})
    const live=await check('GET',watched,'viewer',200)
    assert.deepEqual(live.runs.map(item=>item.id),[pageTwo.runs[0].id,run.id])
    assert.equal(live.runs.at(-1).state.proof.result,'Перепроверено')
    await check('GET',watched,'outsider',403)
  })
})
