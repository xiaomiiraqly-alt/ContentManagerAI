import sharp from 'sharp'
import {advanceProcess} from '../src/process-graph.js'
import {processNextPhoto} from '../server/photo-export-worker.mjs'
import {migrateOpsDatabase} from './ops-migrations.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {registerFeedMonitor} from '../server/feed-monitor.mjs'
import {registerAutonomousPlans} from '../server/autonomous-plans.mjs'
import {researchFeedCandidate} from '../server/autonomous-feed.mjs'
import {registerEditorialProcesses} from '../server/editorial-processes.mjs'
import {registerProcessBatches} from '../server/process-batches.mjs'
import {registerJobOverview} from '../server/job-overview.mjs'
import {nativeStep} from '../server/process-native.mjs'
import {runProcessPass} from '../server/process-worker.mjs'

test('мониторинг, исследование, план, согласование, очередь и повторная проверка роли',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID(),pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-ops-')),user:'postgres',port,password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  await migrateOpsDatabase(pool)
  const actor=randomUUID(),user=async()=>({id:actor}),fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'ops','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','admin')",[actor])
  await pool.query('UPDATE process_worker_control SET paused=false')
  for(const register of [registerFeedMonitor,registerAutonomousPlans,registerEditorialProcesses,registerProcessBatches,registerJobOverview])register(app,db,user,fail)
  async function api(url,method='GET',payload){
    const res=await app.inject({url:'/api/organizations/parks'+url,method,payload})
    assert.ok(res.statusCode<300,url+' '+res.body);return res.json()
  }
  await api('/feed-candidates/import','POST',{url:'https://example.org/feed',xml:'<rss><channel><item><guid>a</guid><title>Наблюдения за птицами</title><link>https://example.org/birds</link><pubDate>2026-01-21</pubDate></item></channel></rss>'})
  await api('/autonomous-plan','PUT',{enabled:true,action:'feed-drafts',intervalHours:1,horizonDays:1,dailyTarget:1,revision:0})
  assert.equal(await researchFeedCandidate(db,async()=>({contentType:'text/plain',raw:Buffer.from('На участке учтено десять птиц.')})),true)
  await api('/autonomous-plan/run','POST',{})
  const post=(await pool.query("SELECT * FROM materials WHERE org_id='parks' AND title='Наблюдения за птицами'")).rows[0]
  assert.equal(post.content.status,'draft');assert.match(post.body,/десять/);assert.equal(post.content.sources[0].url,'https://example.org/birds')
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM production_tasks WHERE material_id=$1',[post.id])).rows[0].n,1)
  await api('/autonomous-plan/run','POST',{})
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM channel_deliveries')).rows[0].n,0)
  assert.equal((await pool.query('SELECT i.stage FROM editorial_ideas i JOIN idea_publications p ON p.idea_id=i.id WHERE p.material_id=$1',[post.id])).rows[0].stage,'research')
  const blueprint={name:'Контролируемая доставка',steps:[
    {id:'check',kind:'approval',label:'Подтвердить версию',needs:[],template:'Версия подготовлена'},
    {id:'send',kind:'delivery',channel:'telegram',label:'Доставка в Telegram',needs:['check'],template:'{{check}}'}]}
  const definition=randomUUID()
  await api('/processes','POST',{id:definition,revision:0,blueprint})
  const makeBatch=()=>api('/process-batches','POST',{id:randomUUID(),name:'Доставка',materials:[{id:post.id,revision:post.revision}],definitionId:definition,definitionRevision:1})
  const first=await makeBatch()
  async function runFor(batch){return (await pool.query('SELECT * FROM editorial_process_runs WHERE batch_id=$1',[batch.id])).rows[0]}
  const run=await runFor(first)
  const approve=r=>api('/processes/runs/'+r.id,'POST',{action:'approve',revision:r.revision,step:'check',result:'Проверено'})
  await assert.rejects(approve(run),/Сначала согласуйте/)
  await pool.query("UPDATE materials SET content=content || jsonb_build_object('status','ready','platforms',jsonb_build_array('telegram')) WHERE id=$1",[post.id])
  await pool.query('INSERT INTO material_approvals(material_id,revision,approved_by,snapshot) SELECT id,revision,$2,content FROM materials WHERE id=$1',[post.id,actor])
  await pool.query("UPDATE channels SET external_id='-1001' WHERE id='parks-telegram'")
  await approve(run)
  const pass=()=>runProcessPass(pool,()=>{throw Error('Модель не ожидается')},{concurrency:1,maxSteps:3})
  await pass();await pass()
  assert.equal((await runFor(first)).state.send.status,'done')
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM channel_deliveries WHERE state='queued'")).rows[0].n,1)
  const second=await makeBatch();await approve(await runFor(second))
  await pool.query("UPDATE memberships SET role='editor' WHERE org_id='parks' AND user_id=$1",[actor]);await pass()
  assert.equal((await runFor(second)).state.send.status,'failed')
  const jobs=await api('/jobs?group=all')
  assert.ok(jobs.rows.some(j=>j.type==='delivery'));assert.ok(jobs.rows.some(j=>j.type==='process'))
  await pool.query("UPDATE memberships SET role='admin' WHERE user_id=$1 AND org_id='parks'",[actor])
  const dir=await mkdtemp(join(tmpdir(),'cm-ops-photos-')),priorRoot=process.env.FILE_ROOT
  process.env.FILE_ROOT=dir;t.after(()=>{if(priorRoot===undefined)delete process.env.FILE_ROOT;else process.env.FILE_ROOT=priorRoot})
  const imageId=randomUUID(),card=randomUUID()
  const input=await sharp({create:{width:24,height:24,channels:3,background:'#468'}}).png().toBuffer()
  await writeFile(join(dir,imageId),input)
  await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks','a.png',$2,'clean',$3)",[imageId,input.length,createHash('sha256').update(input).digest('hex')])
  const content={organization:'parks',title:'Фото',status:'draft',imageAssetId:imageId,platforms:['telegram'],sources:post.content.sources}
  await pool.query("INSERT INTO materials(id,org_id,title,content) VALUES($1,'parks','Фото',$2)",[card,content])
  const mediaDef=randomUUID(),media={name:'Медиапроизводство',steps:[
    {id:'render',kind:'render',label:'Изготовить',needs:[],template:''},
    {id:'attach',kind:'attach',label:'Присоединить',needs:['render'],template:''},
    {id:'approval',kind:'approval',label:'Утвердить',needs:['attach'],template:'{{attach}}'}]}
  await api('/processes','POST',{id:mediaDef,revision:0,blueprint:media})
  const batch=await api('/process-batches','POST',{id:randomUUID(),name:'Фотографии',materials:[{id:card,revision:1}],definitionId:mediaDef,definitionRevision:1})
  await pass();assert.equal((await runFor(batch)).state.render.status,'deferred')
  await processNextPhoto(db,dir)
  await pool.query("UPDATE editorial_process_runs SET state=jsonb_set(state,'{render,retryAt}',to_jsonb(now()::text)) WHERE batch_id=$1",[batch.id]);await pass()
  const final=(await runFor(batch)).state
  assert.equal(final.approval.status,'waiting',JSON.stringify(final))
  const files=(await pool.query('SELECT content FROM materials WHERE id=$1',[card])).rows[0].content.channelFiles.telegram
  assert.equal(files.length,1);assert.notEqual(files[0].id,imageId);assert.ok((await readFile(join(dir,files[0].id))).length)
  const doc=randomUUID(),foreignImage=randomUUID(),sourceHash='a'.repeat(64)
  await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'ministry','Справка.txt',12,'clean',$2)",[foreignImage,sourceHash])
  await pool.query("INSERT INTO knowledge_documents(id,org_id,initial_asset_id,title,revision,shared_with) VALUES($1,'ministry',$2,'Отчёт',1,ARRAY['parks'])",[doc,foreignImage])
  await pool.query('INSERT INTO knowledge_versions(document_id,revision,asset_id,source_hash,page_count,indexed_by) VALUES($1,1,$2,$3,1,$4)',[doc,foreignImage,sourceHash,actor])
  await pool.query("INSERT INTO knowledge_chunks(document_id,revision,page,part,body,body_hash) VALUES($1,1,1,1,'Наблюдения за птицами',$2)",[doc,sourceHash])
  const search=async()=>JSON.parse((await nativeStep(pool,{org_id:'parks'},{kind:'search'},'птицы')).result)
  assert.equal((await search())[0].document_id,doc)
  await pool.query("UPDATE knowledge_documents SET document_state='archived' WHERE id=$1",[doc]);assert.deepEqual(await search(),[])
  await pool.query("UPDATE knowledge_documents SET document_state='current',shared_with='{}' WHERE id=$1",[doc]);assert.deepEqual(await search(),[])
  const continued=advanceProcess({name:'Условие',steps:[{id:'one',label:'Ошибка',kind:'template',needs:[],template:''},
    {id:'two',label:'Результат',kind:'template',needs:['one'],template:'{{one}}',stopWhen:{operator:'contains',value:'ошибка'}},
    {id:'three',label:'Стоп',kind:'template',needs:['two'],template:'дальше'}]},{one:{status:'continued',result:'ошибка'}},'')
  assert.equal(continued.one.status,'continued');assert.equal(continued.three.status,'stopped')
  await api('/jobs/process/'+(await runFor(batch)).id+'/control','PUT',{action:'pause'})
  assert.equal((await runFor(batch)).paused,true)
  await api('/jobs/process/'+(await runFor(batch)).id+'/control','PUT',{action:'resume'})
  assert.ok((await api('/jobs/center?view=decisions')).rows.some(row=>row.title==='Медиапроизводство'))

})
