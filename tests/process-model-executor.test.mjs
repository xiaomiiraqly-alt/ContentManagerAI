import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {requestModel} from '../ai-server.js'
import {processModelExecutor} from '../server/editorial-ai.mjs'

test('шаг сценария использует общий бюджет, кеш, резерв и актуальные права',async t=>{
  const listener=createServer()
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve))
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'process-model-')),port,
    user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','009','010','011','014','015','016','017','064','081']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  const actor=randomUUID(),org='parks'
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'operator','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,$2,'editor')",[actor,org])
  await pool.query("INSERT INTO local_model_routes(org_id,action,model,fallback) VALUES($1,'process-step','primary','reserve')",[org])
  const calls=[]
  const transport=async(payload,config)=>{
    calls.push(config.EDITOR_AI_MODEL)
    assert.equal(payload.action,'process-step')
    if(payload.body==='Нужен резерв' && config.EDITOR_AI_MODEL==='primary')return {status:502,retryable:true,error:'Модель временно занята'}
    return {status:200,data:{text:'Результат из '+config.EDITOR_AI_MODEL},tokens:11}
  }
  const db=drizzle(pool)
  const env={EDITOR_AI_BASE_URL:'http://127.0.0.1:11434/v1'}
  const execute=processModelExecutor(db,{transport,env})
  const input={org,actor,model:'',prompt:'Исходные факты',promptVersion:'1'}
  const first=await execute(input)
  assert.equal(first.status,200)
  assert.equal(first.text,'Результат из primary')
  assert.equal(first.model,'primary')
  assert.equal((await execute(input)).text,first.text)
  assert.deepEqual(calls,['primary'])
  await execute({...input,promptVersion:'2'})
  assert.deepEqual(calls,['primary','primary'])
  const fallback=await execute({...input,prompt:'Нужен резерв'})
  assert.equal(fallback.status,200)
  assert.equal(fallback.text,'Результат из reserve')
  assert.equal(fallback.model,'reserve')
  assert.deepEqual(calls,['primary','primary','primary','reserve'])

  await pool.query('UPDATE organizations SET ai_token_limit=1 WHERE id=$1',[org])
  const exhausted=await execute({...input,prompt:'Новый материал'})
  assert.equal(exhausted.status,429)
  assert.equal((await execute(input)).status,200)
  assert.equal(calls.length,4)
  const records=await pool.query("SELECT model,response_status,tokens,reserved_tokens FROM ai_operations WHERE org_id=$1 AND action='process-step'",[org])
  assert.equal(records.rowCount,4)
  assert.ok(records.rows.some(r=>r.model==='primary' && r.response_status===502 && r.reserved_tokens===0))
  assert.ok(records.rows.some(r=>r.model==='reserve' && r.response_status===200 && Number(r.tokens)===11))

  await pool.query('UPDATE organizations SET ai_token_limit=NULL WHERE id=$1',[org])
  const invalid=processModelExecutor(db,{transport:requestModel,env})
  const fake=t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:'  '}}]}))
  const malformed=await invalid({...input,prompt:'Неполный ответ'})
  assert.equal(malformed.status,502)
  assert.ok(!malformed.text)
  assert.equal(fake.mock.callCount(),1)
  await pool.query('DELETE FROM memberships WHERE user_id=$1 AND org_id=$2',[actor,org])
  const denied=await execute(input)
  assert.equal(denied.status,403)
  assert.ok(!denied.text)
  assert.equal(calls.length,4)
})
