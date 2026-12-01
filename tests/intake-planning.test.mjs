import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import EmbeddedPostgres from 'embedded-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import {planIdeas} from '../server/idea-plan.mjs'
import {bankCandidates} from '../server/series-bank.mjs'

test('группа входящих доступна для плана после проверки всех оригиналов, со сроком открытой задачи',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'intake-plan-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool)
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','006','024','026','027','028','032','033','034','035','037','039','076']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  await pool.query('CREATE TABLE assets(id uuid PRIMARY KEY, org_id text, state text)')
  const {day}=(await pool.query("SELECT ((now() AT TIME ZONE 'Europe/Moscow')::date+7)::text AS day")).rows[0]
  await pool.query("UPDATE weekly_series SET recurrence=$1,horizon_days=0 WHERE org_id='parks'",[{kind:'daily'}])
  const actor=randomUUID(),post=randomUUID(),source=randomUUID(),first=randomUUID(),second=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'owner','test')",[actor])
  await pool.query("INSERT INTO assets VALUES($1,'parks','clean'),($2,'parks','quarantine')",[first,second])
  const content={status:'draft',platforms:['telegram'],tag:'Новости',facts:[{sourceId:source,verified:true}],
    sources:[{id:source}],eventDate:day,approvalDue:day,intakeAssetId:first,intakeAssetIds:[first,second]}
  await pool.query("INSERT INTO materials(id,org_id,title,content) VALUES($1,'parks','Наблюдения',$2)",[post,content])
  await pool.query("INSERT INTO revision_tasks(material_id,assignee,due_on,reason,returned_revision) VALUES($1,$2,$3,'Проверить дату',1)",[post,actor,day])
  assert.deepEqual(await planIdeas(db,'parks',day,day),[])
  assert.deepEqual(await bankCandidates(db,'parks'),[])
  await pool.query("UPDATE assets SET state='clean' WHERE id=$1",[second])
  const [offer]=await planIdeas(db,'parks',day,day)
  assert.equal(offer.id,post)
  assert.equal(offer.date,day)
  assert.equal(offer.approvalDue,day)
  assert.equal(offer.taskDue,day)
  assert.deepEqual((await bankCandidates(db,'parks')).map(row=>row.id),[post])
  await pool.query('UPDATE revision_tasks SET closed=true')
  assert.equal((await planIdeas(db,'parks',day,day))[0].taskDue,null)
})
