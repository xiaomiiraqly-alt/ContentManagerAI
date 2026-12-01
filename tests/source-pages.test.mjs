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
import {registerSourcePages} from '../server/source-pages.mjs'

test('сохранение и повторное чтение первоисточника',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-source-pages-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','016','065','066'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await pool.query('CREATE TABLE restore_delivery_guard(singleton boolean primary key,recovery_id uuid); INSERT INTO restore_delivery_guard VALUES(true,NULL)')
  const owner=randomUUID(),colleague=randomUUID(),outsider=randomUUID()
  for(const [id,org] of [[owner,'parks'],[colleague,'parks'],[outsider,'ministry']]){
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1::uuid,($1::uuid)::text,$2)',[id,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,$2,'editor')",[id,org])
  }
  const link='https://source.example/article',spoofed='https://else.example/post'
  for(const [key,kind,url] of [['found','source-search',link],['another-operation','editorial',spoofed]]){
    const entry={kind,provider:'Тестовый поиск',expiresAt:Date.now()+3600000,results:[{url}]}
    await pool.query("INSERT INTO ai_result_cache VALUES('parks',$1,$2,$3)",[owner,'source-search:'+key,entry])
  }
  let raw
  const markup=(body,nav='Служебное меню')=>Buffer.from('<!DOCTYPE html><html><head><title>Новости парка</title></head><body><main><nav>'+nav+'</nav><article><p>'+body+'</p><script>window.secret="Служебный код";</script></article></main></body></html>')
  const firstBytes=markup('Открылась выставка &amp; экскурсия.')
  raw=firstBytes
  const reads=[]
  registerSourcePages(app,db,async req=>({id:req.headers.actor}),(code,message)=>{throw Object.assign(new Error(message),{statusCode:code})},async url=>{
    reads.push(url)
    return {raw,contentType:'text/html; charset=utf-8'}
  })
  const post=(actor=owner,org='parks',url=link,allowExternal=true)=>app.inject({method:'POST',url:'/api/organizations/'+org+'/source-pages',headers:{actor},payload:{url,allowExternal}})
  const get=(id,actor=owner,org='parks')=>app.inject({method:'GET',url:'/api/organizations/'+org+'/source-pages/'+id,headers:{actor}})
  function ok(response){
    assert.equal(response.statusCode,200,response.body)
    return response.json()
  }
  assert.equal((await post(owner,'parks','https://missing.example')).statusCode,404)
  assert.equal((await post(owner,'parks',spoofed)).statusCode,404)
  assert.equal((await post(colleague)).statusCode,404)
  assert.equal((await post(outsider)).statusCode,403)
  assert.equal((await post(owner,'parks',link,false)).statusCode,403)
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=$1',[randomUUID()])
  assert.equal((await post()).statusCode,409)
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=NULL')
  assert.deepEqual(reads,[])
  const first=ok(await post()),repeat=ok(await post())
  assert.equal(first.text,'Открылась выставка & экскурсия.')
  assert.equal(first.title,'Новости парка')
  assert.equal(first.changed,false)
  assert.equal(first.previousHash,null)
  assert.notEqual(first.id,repeat.id)
  assert.equal(repeat.changed,false)
  assert.equal(repeat.previousHash,first.hash)
  const contents=await pool.query('SELECT raw FROM source_page_contents')
  assert.equal(contents.rowCount,1)
  assert.deepEqual(contents.rows[0].raw,firstBytes)
  raw=markup('Открылась выставка &amp; экскурсия.','Другое меню')
  assert.equal(ok(await post()).changed,false)
  raw=markup('Выставка продлена до пятницы.')
  const changed=ok(await post())
  assert.equal(changed.changed,true)
  assert.equal(changed.previousHash,first.hash)
  assert.notEqual(changed.hash,first.hash)
  assert.deepEqual(ok(await get(first.id,colleague)),first)
  assert.deepEqual(ok(await get(changed.id)),changed)
  assert.equal((await get(first.id,outsider)).statusCode,403)
  assert.equal((await get(first.id,outsider,'ministry')).statusCode,404)
  const download=await get(first.id+'/original',colleague)
  assert.equal(download.statusCode,200)
  assert.equal(download.headers['x-content-type-options'],'nosniff')
  assert.match(download.headers['content-disposition'],/^attachment;/)
  assert.deepEqual(download.rawPayload,firstBytes)
  assert.equal((await get(first.id+'/original',outsider,'ministry')).statusCode,404)
  assert.deepEqual(reads,[link,link,link,link])
})
