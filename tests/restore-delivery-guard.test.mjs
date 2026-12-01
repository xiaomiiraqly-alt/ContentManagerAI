import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {readFile,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import EmbeddedPostgres from 'embedded-postgres'
import {Client} from 'pg'
import {restoredDeliveryCommand} from '../server/prepare-restored-db.mjs'

test('восстановленная база блокирует отправки и требует актуальной сверки перед явным снятием',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-recovery-guard-')),user:'postgres',port,password,
    persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const url='postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres'
  const client=new Client({connectionString:url})
  await client.connect()
  t.after(async()=>{await client.end();await pg.stop()})
  for(const name of ['001','002','003','042','043','044','045','046'])await client.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await client.query('CREATE TABLE schema_versions(version int PRIMARY KEY)')
  await client.query('INSERT INTO schema_versions VALUES(46)')
  const owner=randomUUID(),material=randomUUID(),queued=randomUUID(),sending=randomUUID()
  await client.query("INSERT INTO users(id,login,hash) VALUES($1,'recovery','fixture')",[owner])
  await client.query("INSERT INTO sessions VALUES('old',$1,now()+interval '1 day')",[owner])
  await client.query("INSERT INTO materials(id,org_id,title) VALUES($1,'parks','Тестовый материал')",[material])
  await client.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,'{}',$2)",[material,owner])
  await client.query("INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,state) VALUES($1,$3,1,'parks-vk',$4,'queued'),($2,$3,1,'parks-telegram',$4,'sending')",
    [queued,sending,material,owner])
  await client.query("INSERT INTO placement_edits(material_id,revision,channel_id,edition,body,proposed_by,api_state) VALUES($1,1,'parks-vk',1,'Правка',$2,'pending')",[material,owner])
  await client.query('UPDATE delivery_control SET paused=false')
  const run=promisify(execFile)
  const script=new URL('../server/prepare-restored-db.mjs',import.meta.url)
  const {fileURLToPath}=await import('node:url')
  async function cli(...args){
    const {stdout}=await run(process.execPath,[fileURLToPath(script),...args],{env:{...process.env,RESTORED_DATABASE_URL:url}})
    return JSON.parse(stdout)
  }
  await assert.rejects(run(process.execPath,[fileURLToPath(script)],{env:{...process.env,RESTORED_DATABASE_URL:'',DATABASE_URL:url}}),/Укажите RESTORED_DATABASE_URL/)
  const prepared=await cli()
  const id=prepared.recoveryId
  assert.deepEqual(prepared,{blocked:true,recoveryId:id,cancelledExternalAi:0,revokedSessions:1,uncertainDeliveries:1,uncertainEdits:1})
  assert.equal((await client.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n,0)
  assert.equal((await client.query('SELECT count(*)::int AS n FROM schema_versions WHERE version=63')).rows[0].n,1)
  await client.query(await readFile(new URL('../server/065.sql',import.meta.url),'utf8'))
  await client.query(`INSERT INTO deferred_editor_ai(id,org_id,actor_id,request_hash,payload,state)
    VALUES($1,'parks',$3,'external','{"allowExternal":true}','running'),($2,'parks',$3,'local','{}','waiting')`,[randomUUID(),randomUUID(),owner])
  const repeated=await cli('prepare')
  assert.equal(repeated.recoveryId,id)
  assert.equal(repeated.cancelledExternalAi,1)
  assert.deepEqual((await client.query('SELECT state FROM deferred_editor_ai ORDER BY request_hash')).rows,[{state:'cancelled'},{state:'waiting'}])
  const before=await cli('status')
  assert.equal(before.paused,true);assert.equal(before.reviewCurrent,false)
  assert.deepEqual(before.deliveries.map(row=>row.state).sort(),['queued','unknown'])
  assert.deepEqual(before.edits.map(row=>row.state),['unknown'])
  for(const query of [
    ['UPDATE delivery_control SET paused=false',[]],
    ["UPDATE channel_deliveries SET state='sending' WHERE id=$1",[queued]],
    ["UPDATE placement_edits SET api_state='pending' WHERE material_id=$1",[material]]
  ])await assert.rejects(client.query(...query),{code:'55000'})
  await assert.rejects(restoredDeliveryCommand(client,'release',{id:randomUUID()}),/Идентификатор/)
  await assert.rejects(restoredDeliveryCommand(client,'reconcile',{id,fingerprint:before.fingerprint,note:'Проверено'}),/неподтверждённым/)
  await cli('resolve-edit','--id',id,'--material',material,'--revision','1','--channel','parks-vk','--edition','1','--outcome','absent','--note','Правка отсутствует в проверенном сообщении')
  assert.equal((await client.query('SELECT count(*)::int AS n FROM restore_edit_reviews')).rows[0].n,1)
  await client.query("UPDATE channel_deliveries SET state='failed',reconciled_by=$2,reconciled_at=now(),reconciliation_note='Публикации нет' WHERE id=$1",[sending,owner])
  await assert.rejects(restoredDeliveryCommand(client,'release',{id}),/актуальная сверка/)
  const ready=await cli('status')
  assert.notEqual(ready.fingerprint,before.fingerprint)
  await assert.rejects(restoredDeliveryCommand(client,'reconcile',{id,fingerprint:before.fingerprint,note:'Старая сверка'}),/Журнал изменился/)
  await cli('reconcile','--id',id,'--fingerprint',ready.fingerprint,'--note','Проверены каналы и очередь тестовой копии')
  assert.equal((await cli('status')).reviewCurrent,true)
  await client.query("UPDATE channels SET external_id='новая цель' WHERE id='parks-vk'")
  assert.equal((await cli('status')).reviewCurrent,false)
  await assert.rejects(restoredDeliveryCommand(client,'release',{id}),/актуальная сверка/)
  const current=await cli('status')
  await cli('reconcile','--id',id,'--fingerprint',current.fingerprint,'--note','Повторная сверка тестовой цели')
  assert.deepEqual(await cli('release','--id',id),{blocked:false,recoveryId:id,paused:true})
  const after=await cli('status')
  assert.equal(after.blocked,false);assert.equal(after.paused,true)
  assert.equal((await client.query('SELECT state FROM channel_deliveries WHERE id=$1',[queued])).rows[0].state,'queued')
  assert.ok((await client.query('SELECT released_at FROM restore_delivery_cases WHERE id=$1',[id])).rows[0].released_at)
  await client.query('UPDATE delivery_control SET paused=false')
  assert.equal((await cli('status')).paused,false)
})
