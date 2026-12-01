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
import {registerInteragencyTransfers} from '../server/interagency-transfers.mjs'

test('межведомственное предложение передаёт только согласованный текст и сохраняет общий повод',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-transfer-')),user:'postgres',port,password,
    persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','002','020','021','058']){
    await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  }
  await pool.query("INSERT INTO organizations VALUES('third','Другое учреждение')")
  const actors={}
  for(const [name,org,role] of [['author','parks','editor'],['reader','parks','viewer'],['target','ministry','editor'],['outside','third','admin']]){
    const id=randomUUID()
    actors[name]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,name,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,org,role])
  }
  registerInteragencyTransfers(app,drizzle(pool),async req=>({id:actors[req.headers['x-fixture-user']]}),
    (statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})})
  async function req(method,org,payload,status=200,actor='author'){
    const response=await app.inject({method,url:'/api/organizations/'+org+'/transfers',headers:{'x-fixture-user':actor},payload})
    assert.equal(response.statusCode,status,response.body)
    return response.json()
  }
  const material=randomUUID(),draft=randomUUID(),secret='Скрытая редакционная заметка'
  const original={title:'День наблюдений',body:'Начались наблюдения.\n\nПресс-служба ООПТ',tag:'Новости',eventDate:'2026-03-15',
    rubricSignature:'Пресс-служба ООПТ',versions:{vk:'Текст VK\n\nПресс-служба ООПТ\n\n#Новости',telegram:'Не выбрано'},
    channelFiles:{vk:[{name:'photos.zip'}]},editorialBrief:secret,internalToken:'sensitive',status:'review'}
  const live={...original,title:'Служебное название',body:'Внутренний текст',status:'ready'}
  await pool.query("INSERT INTO materials(id,org_id,title,body,content) VALUES($1,'parks',$2,$3,$4),($5,'parks','Черновик','',$6)",
    [material,live.title,live.body,live,draft,{status:'draft'}])
  await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,1,$2,$3)',
    [material,original,actors.author])
  const offer={id:randomUUID(),materialId:material,sourceRevision:1,targetOrg:'ministry',mode:'exact',intervalMinutes:90,
    platforms:['vk'],allowedRubrics:['Новости','ООПТ'],instructions:'Проверить подпись получателя'}
  const sourceList=await req('GET','parks')
  assert.deepEqual(sourceList.approved,[{id:material,revision:1,title:original.title,tag:original.tag}])
  assert.deepEqual(sourceList.organizations.find(row=>row.id==='ministry').platforms,['max','telegram','vk'])
  await req('GET','parks',undefined,403,'target')
  await req('POST','parks',offer,403,'reader')
  await req('POST','parks',{...offer,materialId:draft},409)
  await req('POST','parks',{...offer,sourceRevision:2},409)
  await req('POST','parks',{...offer,targetOrg:'parks'},422)
  await req('POST','parks',{...offer,platforms:['missing']},422)
  await req('POST','parks',{...offer,allowedRubrics:['Другое']},422)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM editorial_events')).rows[0].n,0)
  const [created,repeat]=await Promise.all([req('POST','parks',offer),req('POST','parks',{...offer,allowedRubrics:['ООПТ','Новости']})])
  assert.deepEqual(created,repeat)
  assert.deepEqual(created,{id:offer.id,status:'offered'})
  assert.deepEqual(await req('POST','parks',{...offer,id:randomUUID()}),created)
  await req('POST','parks',{...offer,id:randomUUID(),mode:'adapt'},409)
  const {rows:[saved]}=await pool.query('SELECT * FROM interagency_transfers WHERE id=$1',[offer.id])
  assert.deepEqual(saved.snapshot,{title:original.title,body:'Начались наблюдения.',tag:'Новости',eventDate:'2026-03-15',versions:{vk:'Текст VK\n\n#Новости'}})
  const source=(await pool.query('SELECT * FROM materials WHERE id=$1',[material])).rows[0]
  assert.equal(source.event_id,saved.event_id)
  assert.equal(source.revision,1)
  assert.deepEqual(source.content,live)
  const target=await req('GET','ministry',undefined,200,'target')
  const [entry]=target.inbox
  assert.equal(entry.eventId,saved.event_id);assert.equal(entry.targetMaterialId,null)
  assert.equal(entry.body,saved.snapshot.body);assert.deepEqual(entry.platforms,['vk'])
  assert.deepEqual(target.approved,[]);assert.deepEqual(target.outbox,[])
  assert.ok(!JSON.stringify(target).includes(secret))
  assert.equal((await req('GET','third',undefined,200,'outside')).inbox.length,0)
  const sender=await req('GET','parks',undefined,200,'reader')
  assert.deepEqual(sender.outbox,target.inbox)
  assert.deepEqual(sender.inbox,[])
  await pool.query("UPDATE materials SET revision=2,content=content||$2::jsonb WHERE id=$1",[material,{status:'review',body:'Ручные правки'}])
  assert.deepEqual(await req('POST','parks',offer),created)
  assert.deepEqual((await req('GET','parks')).approved,[])
  assert.equal((await req('GET','ministry',undefined,200,'target')).inbox[0].body,'Начались наблюдения.')
  await pool.query("UPDATE materials SET content=content||$2::jsonb WHERE id=$1",[material,{status:'published'}])
  await pool.query('INSERT INTO material_approvals(material_id,revision,snapshot,approved_by) VALUES($1,2,$2,$3)',[material,{...original,title:'Вторая версия'},actors.author])
  const next=await req('POST','parks',{...offer,id:randomUUID(),sourceRevision:2})
  assert.notEqual(next.id,created.id)
  assert.equal((await pool.query('SELECT count(DISTINCT event_id)::int AS n FROM interagency_transfers')).rows[0].n,1)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM materials')).rows[0].n,2)
})
