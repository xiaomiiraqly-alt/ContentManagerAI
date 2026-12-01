import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {readFile,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerEditorialProcesses} from '../server/editorial-processes.mjs'
import {advanceProcess} from '../src/process-graph.js'
import {registerProcessWorker,runProcessPass} from '../server/process-worker.mjs'

test('фоновый обработчик процессов',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-process-worker-')),port,
    user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','009','053','054','055','074'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  const actor=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'worker-owner','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[actor])
  const modelStep=id=>({id,label:id,kind:'model',template:'Текст {{input}}',needs:[],model:'planned',promptVersion:'v3'})
  async function createRun(steps=[modelStep('modelA')]){
    const definition=randomUUID(),id=randomUUID(),blueprint={name:'Процесс',steps},input='наблюдения'
    await pool.query("INSERT INTO editorial_processes(id,org_id,blueprint) VALUES($1,'parks',$2)",[definition,blueprint])
    await pool.query(`INSERT INTO editorial_process_runs(id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by)
      VALUES($1,'parks',$2,1,$3,$4,$4,$5,$6)`,[id,definition,blueprint,input,advanceProcess(blueprint,{},input),actor])
    return id
  }
  async function state(run){return (await pool.query('SELECT state FROM editorial_process_runs WHERE id=$1',[run])).rows[0].state}
  const once=fn=>runProcessPass(pool,fn,{maxSteps:1})
  const success=async()=>({status:200,text:'Готово',model:'actual'})
  function suspended(){
    const started=Promise.withResolvers(),response=Promise.withResolvers()
    const pass=once(async request=>{started.resolve(request);return response.promise})
    return {pass,started:Promise.race([pass.then(()=>{throw Error('Шаг не был запущен')}),started.promise]),finish:text=>response.resolve({status:200,text})}
  }

  await t.test('регистрация расписания и стартовой задачи',async()=>{
    const calls=[],boss={}
    for(const method of ['createQueue','work','schedule','send'])boss[method]=async(...args)=>calls.push([method,...args])
    await registerProcessWorker(boss,pool,success)
    assert.deepEqual(calls.map(call=>call[0]),['createQueue','work','schedule','send'])
    assert.ok(calls.every(call=>call[1]==='editorial-process-models'))
    assert.equal(calls[2][2],'* * * * *')
    assert.equal(calls[3][3].singletonKey,'startup')
  })

  await t.test('параллельные захваты выполняют каждый шаг один раз и продолжают независимую ветвь',async()=>{
    const id=await createRun([modelStep('a'),modelStep('b'),{id:'review',label:'Проверка',kind:'approval',needs:['a'],template:'{{a}}'}])
    const slow=suspended(),first=await slow.started
    assert.deepEqual(first,{org:'parks',actor,model:'planned',prompt:'Текст наблюдения',promptVersion:'v3',runId:id,stepId:'a'})
    const seen=[]
    await Promise.all(Array.from({length:6},()=>once(async request=>{seen.push(request.stepId);return success()})))
    assert.deepEqual(seen,['b'])
    assert.equal((await state(id)).b.model,'actual')
    slow.finish('Первый итог')
    assert.equal((await slow.pass).done,1)
    assert.equal((await state(id)).review.result,'Первый итог')
    assert.equal((await state(id)).review.status,'waiting')
  })

  await t.test('повтор после потери работника отбрасывает запоздалый результат',async()=>{
    const id=await createRun(),slow=suspended()
    await slow.started
    await pool.query(`UPDATE editorial_process_runs SET state=jsonb_set(state,'{modelA,leaseUntil}',to_jsonb((now()-interval '1 minute')::text)) WHERE id=$1`,[id])
    assert.equal((await once(success)).done,1)
    slow.finish('Старое значение')
    assert.equal((await slow.pass).discarded,1)
    assert.equal((await state(id)).modelA.result,'Готово')
    assert.equal((await state(id)).modelA.attempts,2)
  })

  await t.test('429 и 503 откладывают шаг с растущей задержкой, остальные ошибки завершают его',async()=>{
    const id=await createRun()
    const quotaReset=new Date(Date.now()+4*60*60*1000)
    assert.equal((await once(async()=>({status:429,retryAt:quotaReset}))).deferred,1)
    assert.equal((await state(id)).modelA.retryAt,quotaReset.toISOString())
    let earlyCalls=0
    await once(async()=>{earlyCalls++;return success()})
    assert.equal(earlyCalls,0)
    await pool.query(`UPDATE editorial_process_runs SET state=jsonb_set(state,'{modelA,retryAt}',to_jsonb((now()-interval '1 minute')::text)) WHERE id=$1`,[id])
    const delays=[]
    for(const status of [429,503]){
      const result=await once(async()=>({status}))
      assert.equal(result.deferred,1)
      const row=(await state(id)).modelA
      assert.equal(row.status,'deferred')
      delays.push(Date.parse(row.retryAt)-Date.now())
      let calls=0
      await once(async()=>{calls++;return success()})
      assert.equal(calls,0)
      await pool.query(`UPDATE editorial_process_runs SET state=jsonb_set(state,'{modelA,retryAt}',to_jsonb((now()-interval '1 minute')::text)) WHERE id=$1`,[id])
    }
    assert.ok(delays[0]>50000 && delays[1]>delays[0]+50000)
    assert.equal((await once(async()=>({status:422}))).failed,1)
    assert.equal((await state(id)).modelA.status,'failed')
  })

  await t.test('общая пауза прерывает право старого обработчика на запись',async()=>{
    const id=await createRun(),slow=suspended()
    await slow.started
    await pool.query('UPDATE process_worker_control SET paused=true,revision=revision+1')
    let called=false
    await once(async()=>{called=true;return success()})
    assert.equal(called,false)
    await pool.query('UPDATE process_worker_control SET paused=false,revision=revision+1')
    assert.equal((await once(success)).done,1)
    slow.finish('Ответ до паузы')
    assert.equal((await slow.pass).discarded,1)
    assert.equal((await state(id)).modelA.result,'Готово')
  })

  await t.test('пауза и смена входа через API исключают перезапись новых данных',async()=>{
    const app=Fastify()
    registerEditorialProcesses(app,drizzle(pool),async()=>({id:actor}),(statusCode,message)=>{
      throw Object.assign(new Error(message),{statusCode})
    })
    try{
      const id=await createRun()
      async function change(action,input){
        const {rows:[{revision}]}=await pool.query('SELECT revision FROM editorial_process_runs WHERE id=$1',[id])
        const response=await app.inject({method:'POST',url:'/api/organizations/parks/processes/runs/'+id,payload:{action,input,revision}})
        assert.equal(response.statusCode,200,response.body)
      }
      const beforePause=suspended()
      await beforePause.started
      await change('pause')
      await change('resume')
      const beforeEdit=suspended()
      await beforeEdit.started
      beforePause.finish('Ответ до паузы')
      assert.equal((await beforePause.pass).discarded,1)
      await change('change-input','Новые сведения')
      let actualPrompt
      await once(async request=>{actualPrompt=request.prompt;return {status:200,text:'Новый результат',model:'actual'}})
      assert.equal(actualPrompt,'Текст Новые сведения')
      beforeEdit.finish('Ответ со старыми сведениями')
      assert.equal((await beforeEdit.pass).discarded,1)
      assert.equal((await state(id)).modelA.result,'Новый результат')
    }finally{await app.close()}
  })

  await t.test('никакого выполнения после отзыва прав автора',async()=>{
    const id=await createRun()
    await pool.query("UPDATE memberships SET role='viewer' WHERE user_id=$1",[actor])
    let called=false
    const result=await once(async()=>{called=true;return success()})
    assert.equal(called,false)
    assert.equal(result.failed,1)
    assert.match((await state(id)).modelA.error,/прав/)
  })
})
