import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import EmbeddedPostgres from 'embedded-postgres'
import {processModelExecutor} from '../server/editorial-ai.mjs'

test('две карточки делят один резерв пакета, кеш доступен после исчерпания лимита',async t=>{
  const listener=createServer()
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve))
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'batch-budget-')),port,
    user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','009','010','011','014','015','016','017','064','053','054','055','081']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actor=randomUUID(),definition=randomUUID(),batch=randomUUID(),org='parks',limit=5200
  const materials=[randomUUID(),randomUUID()],runs=[randomUUID(),randomUUID()]
  const blueprint={name:'Редактура',steps:[{id:'rewrite',kind:'model',label:'Редактура',needs:[],template:'{{input}}',promptVersion:'1'}]}
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'operator','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,$2,'editor')",[actor,org])
  await pool.query('INSERT INTO editorial_processes(id,org_id,blueprint) VALUES($1,$2,$3)',[definition,org,blueprint])
  await pool.query(`INSERT INTO editorial_process_batches(id,org_id,name,definition_id,definition_revision,selection,token_limit,created_by)
    VALUES($1,$2,'Тестовый пакет',$3,1,$4,$5,$6)`,[batch,org,definition,JSON.stringify(materials.map(id=>({id,revision:1}))),limit,actor])
  for(const [index,id] of materials.entries()){
    await pool.query("INSERT INTO materials(id,org_id,title) VALUES($1,$2,$3)",[id,org,'Материал '+index])
    await pool.query(`INSERT INTO editorial_process_runs
      (id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by,batch_id,batch_position,source_material_id,source_revision,source_snapshot)
      VALUES($1,$2,$3,1,$4,'Тест','Тест','{}',$5,$6,$7,$8,1,$9)`,[runs[index],org,definition,blueprint,actor,batch,index,id,{id,revision:1}])
  }

  const entered=Promise.withResolvers(),release=Promise.withResolvers()
  let calls=0
  const transport=async()=>{
    calls++
    if(calls===1){entered.resolve();await release.promise}
    return {status:200,data:{text:'Записанный результат'},tokens:limit}
  }
  const execute=processModelExecutor(drizzle(pool),{transport,env:{EDITOR_AI_MODEL:'local'}})
  const first={org,actor,runId:runs[0],stepId:'rewrite',prompt:'Текст первого материала',promptVersion:'1'}
  const second={...first,runId:runs[1],prompt:'Текст второго материала'}
  const started=execute(first)
  try{
    await Promise.race([entered.promise,started.then(result=>{throw new Error('Вызов модели не начался: '+result.status)})])
    const denied=await execute(second)
    assert.equal(denied.status,429)
    assert.equal(calls,1)
    const reserved=await pool.query('SELECT process_run_id,process_step_id,reserved_tokens,finished_at FROM ai_operations')
    assert.equal(reserved.rowCount,1)
    assert.equal(reserved.rows[0].process_run_id,runs[0])
    assert.equal(reserved.rows[0].process_step_id,'rewrite')
    assert.ok(reserved.rows[0].reserved_tokens<=limit && reserved.rows[0].reserved_tokens>limit/2)
    assert.equal(reserved.rows[0].finished_at,null)
  }finally{release.resolve()}
  assert.equal((await started).status,200)
  assert.equal((await execute(second)).status,429)
  const cached=await execute({...second,prompt:first.prompt})
  assert.equal(cached.status,200)
  assert.equal(cached.text,'Записанный результат')
  assert.equal(calls,1)
  await pool.query('UPDATE editorial_process_batches SET cancelled=true,token_limit=NULL WHERE id=$1',[batch])
  const cancelled=await execute({...second,prompt:'Новый промт отменённого пакета'})
  assert.equal(cancelled.status,409)
  assert.equal(calls,1)
  const ledger=await pool.query('SELECT process_run_id,process_step_id,tokens,finished_at FROM ai_operations')
  assert.equal(ledger.rowCount,1)
  assert.equal(ledger.rows[0].process_run_id,runs[0])
  assert.equal(ledger.rows[0].process_step_id,'rewrite')
  assert.equal(Number(ledger.rows[0].tokens),limit)
  assert.ok(ledger.rows[0].finished_at)
})
