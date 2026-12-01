import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {testDatabasePool} from './test-database-pool.mjs'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import EmbeddedPostgres from 'embedded-postgres'
import {registerGlobalSearch} from '../server/global-search.mjs'

test('поиск изолирует учреждения, файлы и подтверждённые выдержки',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'global-search-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  async function migrate(name){await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))}
  await migrate('001')
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  for(const name of ['004','012','018','019','020','021','025','051','052','064','067','071','076'])await migrate(name)
  const user=randomUUID()
  await pool.query("INSERT INTO users (id,login,hash) VALUES ($1,'editor','fixture')",[user])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[user])
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerGlobalSearch(app,db,async()=>({id:user}),fail)
  async function search(q,opts={}){
    const res=await app.inject({url:'/api/search?'+new URLSearchParams({q,...opts})})
    assert.equal(res.statusCode,200,res.body)
    return res.json()
  }
  const term='Важное 50%_A',event=randomUUID(),idea=randomUUID(),other=randomUUID(),source='https://example.org/news'
  await pool.query('INSERT INTO editorial_events(id,title,shared_fact,created_by) VALUES($1,$2,$3,$4)',[event,'Общее событие',term,user])
  await pool.query("INSERT INTO materials(id,org_id,event_id,title,body,content) VALUES ($1,'parks',$2,'Идея','Свободная тема',$3),($4,'ministry',$2,'Чужая карточка',$5,$6)",
    [idea,event,{status:'draft',sources:[{excerpt:'Доказательство '+term}]},other,term,{status:'ready'}])
  const clean=randomUUID(),dirty=randomUUID(),stale=randomUUID(),audio=randomUUID(),foreign=randomUUID()
  const hash='1'.repeat(64),otherHash='2'.repeat(64)
  for(const [id,org,status,name] of [[clean,'parks','clean','report.pdf'],[dirty,'parks','quarantine','other.pdf'],[stale,'parks','clean','old.pdf'],[audio,'parks','clean','голос.wav'],[foreign,'ministry','clean','скрыто.pdf']]){
    await pool.query('INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,$2,$3,10,$4,$5)',[id,org,name,status,hash])
    if(id===audio)await pool.query('INSERT INTO asset_transcripts(asset_id,source_hash,transcript) VALUES($1,$2,$3)',[id,hash,'Речь '+term])
    else await pool.query('INSERT INTO asset_ocr(asset_id,source_hash,recognized_text) VALUES($1,$2,$3)',[id,id===stale?otherHash:hash,'До '.repeat(400)+term+' после'])
  }
  for(const [id,revision,author,sourceLabel,terms] of [
    [audio,1,'Старая подпись','Прежний архив','Отозванное разрешение'],
    [audio,2,'Ирина Клёнова','Экспедиционный архив','Условия редакционного использования'],
    [dirty,1,'Ирина Клёнова','Экспедиционный архив','Условия редакционного использования'],
    [foreign,1,'Ирина Клёнова','Экспедиционный архив','Условия редакционного использования']
  ]){
    await pool.query('INSERT INTO asset_rights_versions(asset_id,revision,author,source,terms,verified,updated_by) VALUES($1,$2,$3,$4,$5,true,$6)',
      [id,revision,author,sourceLabel,terms,user])
  }
  for(const current of ['Ирина Клёнова','Экспедиционный архив','Условия редакционного использования']){
    assert.deepEqual((await search(current)).rows.map(r=>r.assetId),[audio])
  }
  for(const historical of ['Старая подпись','Прежний архив','Отозванное разрешение']){
    assert.equal((await search(historical)).rows.length,0)
  }
  assert.equal((await search('Ирина Клёнова',{organization:'ministry'})).rows.length,0)
  for(const [externalId,url] of [['1',source],['2','https://user:pass@example.org/x'],['3','https://example.org/x?token=hidden'],['4','http://127.0.0.1/x']]){
    await pool.query("INSERT INTO publication_archive(id,channel_id,external_id,source_url,original_text,published_at,imported_by) VALUES($1,'parks-vk',$2,$3,$4,now(),$5)",[randomUUID(),externalId,url,term,user])
  }
  await pool.query("INSERT INTO feed_sources(id,org_id,url,title) VALUES($1,'parks',$2,'Лента')",[randomUUID(),source])
  await pool.query("INSERT INTO feed_candidates(id,org_id,feed_url,entry_key,article_url,title,imported_by) VALUES($1,'parks',$2,'key',$3,$4,$5)",[randomUUID(),source,source+'/feed',term,user])
  await pool.query("INSERT INTO ecology_dates(id,org_id,title,event_date,lead_days,source_url,source_excerpt,source_date) VALUES($1,'parks','Календарь',current_date,2,$2,$3,current_date)",[randomUUID(),source+'/calendar',term])
  const {rows}=await search('50%_a')
  assert.equal(rows.length,10)
  assert.ok(rows.every(r=>r.org==='parks' && r.snippet.includes('50%_A')))
  assert.ok(rows.every(r=>!r.materialId||r.materialId!==other))
  assert.deepEqual(rows.filter(r=>r.assetId).map(r=>r.assetId).sort(),[clean,audio].sort())
  assert.ok(rows.find(r=>r.assetId===clean).snippet.startsWith('…'))
  assert.deepEqual(rows.filter(r=>r.sourceUrl).map(r=>r.sourceUrl).sort(),[source,source+'/calendar',source+'/feed'].sort())
  assert.equal(rows.find(r=>r.id==='event/'+event).materialId,idea)
  assert.equal((await search(term,{organization:'ministry'})).rows.length,0)
  assert.equal((await search('50xxxya')).rows.length,0)
  assert.equal((await search(term,{type:'media'})).rows[0].assetId,audio)
  assert.equal((await search('Идея',{type:'idea'})).rows[0].materialId,idea)
  await pool.query("INSERT INTO materials(id,org_id,title,planned_on,content) SELECT gen_random_uuid(),'parks','Годовой план',current_date,'{}'::jsonb FROM generate_series(1,32)")
  const first=await search('Годовой план',{type:'publication'}),second=await search('Годовой план',{type:'publication',page:1})
  assert.equal(first.hasMore,true)
  assert.equal(second.hasMore,false)
  assert.equal(new Set([...first.rows,...second.rows].map(r=>r.id)).size,32)
  assert.deepEqual((await search('Годовой план',{type:'publication'})).rows,first.rows)
})
