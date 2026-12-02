import {editorialMigration} from './editorial-migration-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerKnowledgeDocuments} from '../server/knowledge-documents.mjs'
import {extractKnowledgePages} from '../server/knowledge-extract.mjs'
import {extractPdfPages} from '../server/pdf-pages.mjs'

test('База знаний выдаёт только текущие проверенные страницы доступного учреждения',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const directory=await mkdtemp(join(tmpdir(),'cm-knowledge-integration-'))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(directory,'db'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  const root=join(directory,'files')
  t.after(async()=>{await app.close();await closePool();await pg.stop();await rm(root,{recursive:true,force:true})})
  await mkdir(root)
  async function migrate(version){await pool.query(await readFile(new URL('../server/'+version+'.sql',import.meta.url),'utf8'))}
  await migrate('001')
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  for(const version of ['004','064','071'])await migrate(version)
  await editorialMigration(pool,['knowledge_documents','knowledge_versions','editorial_reference_entries'])
  const actors={}
  for(const [key,org,role] of [['writer','parks','editor'],['reader','parks','viewer'],['other','ministry','editor']]){
    actors[key]=randomUUID()
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[actors[key],key,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[actors[key],org,role])
  }
  async function asset(org,name,text,state='clean'){
    const id=randomUUID(),bytes=Buffer.from(text),hash=createHash('sha256').update(bytes).digest('hex')
    await pool.query('INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,$2,$3,$4,$5,$6)',[id,org,name,bytes.length,state,hash])
    await writeFile(join(root,id),bytes)
    return id
  }
  // TXT is genuinely extracted. For PDF only the local pdftotext process output is simulated.
  async function extract(bytes,name){
    if(!name.endsWith('.pdf'))return extractKnowledgePages(bytes,name)
    return extractPdfPages(bytes,{execute:async()=>({stdout:'Вводная страница\fПеречень территорий\f'})})
  }
  const semantic=async()=>{throw Object.assign(new Error('Локальная модель недоступна.'),{statusCode:503})}
  registerKnowledgeDocuments(app,db,async req=>({id:req.headers.actor}),{root,extract,semantic})
  const request=(path,method='GET',payload,actor='writer')=>app.inject({method,url:path,headers:{actor:actors[actor]},payload})
  const base='/api/organizations/parks/knowledge-documents'
  const otherBase=base.replace('parks','ministry')
  async function json(responsePromise,status=200){
    const res=await responsePromise
    assert.equal(res.statusCode,status,res.body)
    return res.json()
  }
  const index=(data,actor='writer',scope=base)=>request(scope,'POST',data,actor)
  const search=(q,actor='reader')=>json(request('/api/organizations/parks/knowledge-search','POST',{q,mode:'text'},actor))
  const old=await asset('parks','Сводка.txt','Архивный подсчёт\fПолярная сова')
  const fresh=await asset('parks','Сводка-2.txt','Численность птиц\fМаркер <script>alert("текст")</script> & наблюдения')
  const pdf=await asset('parks','Приложение.pdf','%PDF-1.6\nfixture')
  const quarantined=await asset('parks','Закрытый.txt','Маркер недоступного файла','quarantine')
  const foreign=await asset('ministry','Другой.txt','Маркер чужого документа')
  const initial={title:'Сводка',assetId:old}
  const [created,duplicate]=await Promise.all([json(index(initial)),json(index(initial))])
  assert.deepEqual(duplicate,created)
  assert.equal(created.revision,1)
  const page=(rev,n)=>base+'/'+created.id+'/revisions/'+rev+'/pages/'+n
  assert.match((await request(page(1,2),'GET',undefined,'reader')).body,/Полярная сова/)
  assert.equal((await search('сова')).rows[0].page,2)
  const combined=await json(request('/api/organizations/parks/knowledge-search','POST',{q:'сова',mode:'combined'}))
  assert.equal(combined.modeUsed,'text')
  assert.equal(combined.rows[0].page,2)
  assert.match(combined.notice,/Локальная модель недоступна/)
  await json(request('/api/organizations/parks/knowledge-search','POST',{q:'сова',mode:'semantic'}),503)
  await json(index({title:'Чужой',assetId:foreign},'other',otherBase))
  await json(index({title:'Нельзя',assetId:fresh},'reader'),403)
  await json(index({title:'Карантин',assetId:quarantined}),409)
  await json(index({title:'Другой',assetId:foreign}),404)
  await json(request(base,'GET',undefined,'other'),403)
  await json(request(page(1,2),'GET',undefined,'other'),403)
  const newInput={documentId:created.id,revision:1,assetId:fresh,title:'Сводка <новая> & итоги'}
  const [updated,repeated]=await Promise.all([json(index(newInput)),json(index(newInput))])
  assert.deepEqual(updated,{id:created.id,revision:2})
  assert.deepEqual(repeated,updated)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM knowledge_versions WHERE document_id=$1',[created.id])).rows[0].n,2)
  await json(index({...newInput,assetId:old,title:'Конфликтующая редакция'}),409)
  await json(request(page(1,2)),404)
  const original=page(1,2)+'/original'
  const historical=await request(original,'GET',undefined,'reader')
  const oldHash=createHash('sha256').update('Архивный подсчёт\fПолярная сова').digest('hex')
  assert.equal(historical.statusCode,302)
  assert.equal(historical.headers.location,'/api/assets/'+old+'/download?sha256='+oldHash)
  await json(request(original,'GET',undefined,'other'),403)
  await json(request(page(1,3)+'/original'),404)
  await json(request(page(2,3)),404)
  assert.deepEqual((await search('сова')).rows,[])
  const hits=(await search('Маркер')).rows
  assert.equal(hits.length,1)
  assert.deepEqual([hits[0].documentId,hits[0].assetId,hits[0].page,hits[0].revision,hits[0].format],[created.id,fresh,2,2,'txt'])
  const rendered=await request(page(2,2),'GET',undefined,'reader')
  assert.equal(rendered.statusCode,200)
  assert.match(rendered.headers['content-type'],/^text\/html/)
  assert.match(rendered.headers['content-security-policy'],/default-src 'none'/)
  assert.match(rendered.body,/Сводка &lt;новая&gt; &amp; итоги/)
  assert.match(rendered.body,/&lt;script&gt;alert\(&quot;текст&quot;\)&lt;\/script&gt;/)
  assert.ok(!rendered.body.includes('<script>'))
  assert.ok(rendered.body.includes('/api/assets/'+fresh+'/download'))
  const appendix=await json(index({title:'Приложение',assetId:pdf}))
  assert.deepEqual((await search('территорий')).rows.map(hit=>[hit.documentId,hit.page,hit.format]),[[appendix.id,2,'pdf']])
  await pool.query("UPDATE memberships SET role='admin' WHERE user_id=$1",[actors.writer])
  await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[actors.writer])
  const sharing={revision:0,sharedWith:['ministry'],state:'current',validUntil:null,note:'Проверено редакцией'}
  const policy=base+'/'+created.id+'/policy'
  await json(request(policy,'PUT',sharing,'reader'),403)
  await json(request(policy,'PUT',sharing))
  const sharedPage=page(2,2).replace('parks','ministry')
  assert.match((await request(sharedPage,'GET',undefined,'other')).body,/Маркер/)
  assert.match((await request(sharedPage+'/original','GET',undefined,'other')).body,/Маркер/)
  await json(request(policy,'PUT',sharing),409)
  await json(request(policy,'PUT',{...sharing,revision:1,validUntil:'2000-01-01'}))
  await json(request(sharedPage,'GET',undefined,'other'),404)
  await json(request(policy,'PUT',{...sharing,revision:2,sharedWith:[]}))
  await json(request(sharedPage+'/original','GET',undefined,'other'),404)
  const refpath=base.replace('knowledge-documents','knowledge-references')
  const reference={revision:0,kind:'species',name:'Сова',information:'Описание вида',url:'https://example.test/animals',checkedOn:'2025-01-01',validUntil:null}
  const rid=randomUUID()
  await json(request(refpath+'/'+rid,'PUT',reference))
  assert.equal((await json(request(refpath+'?q='+encodeURIComponent('Сова на зимовке'))))[0].id,rid)
  await json(request(refpath+'/'+rid,'PUT',reference),409)
  await pool.query("UPDATE assets SET state='quarantine' WHERE id=$1",[fresh])
  assert.deepEqual((await search('Маркер')).rows,[])
  await json(request(page(2,2)),404)
  await json(request(page(2,2)+'/original'),404)
  const catalog=await json(request(base,'GET',undefined,'reader'))
  assert.deepEqual(catalog.documents.map(row=>row.id),[appendix.id])
  assert.deepEqual(catalog.assets.map(row=>row.id).sort(),[old,pdf].sort())
})
