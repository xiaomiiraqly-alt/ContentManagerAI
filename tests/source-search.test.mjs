import {editorialMigration} from './editorial-migration-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {runSourceSearch} from '../server/source-search.mjs'

test('поиск источников соблюдает разрешения, кеш, резерв, время квоты и блокировку восстановления',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-source-search-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool)
  t.after(async()=>{await closePool();await pg.stop()})
  for(const name of ['001','006','007','008','016','064','082','088','144'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await editorialMigration(pool,['free_ai_reservations','free_ai_providers'])
  await pool.query('CREATE TABLE restore_delivery_guard(singleton boolean primary key,recovery_id uuid); INSERT INTO restore_delivery_guard VALUES(true,NULL)')
  const first={id:randomUUID()},second={id:randomUUID()}
  for(const actor of [first,second]){
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1::uuid,($1::uuid)::text,$2)',[actor.id,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[actor.id])
  }
  const local=randomUUID(),backup=randomUUID()
  for(const [id,kind,url] of [[local,'searxng','http://127.0.0.1:8080'],[backup,'exa','https://api.exa.ai']]){
    await pool.query(`INSERT INTO free_ai_providers (id,org_id,name,kind,base_url,local,enabled,free_confirmed,request_limit,window_seconds,updated_by)
      VALUES($1,'parks',$2,$2,$3,$4,true,true,10,3600,$5)`,[id,kind,url,id===local,first.id])
    await pool.query("INSERT INTO free_ai_routes VALUES($1,'search','default',0,true,true)",[id])
  }
  const calls=[]
  let rateLimit=true
  const transport=async(query,route)=>{
    calls.push([query,route.id])
    if(route.operation==='image-search')return {status:200,data:{results:[{title:query,url:'https://source.example/a',
      imageUrl:'https://cdn.example/a.jpg',author:'Фотограф',terms:'Указание авторства'}]}}
    if(query.includes(' site:'))return {status:200,data:{results:[
      {url:'https://пример.рф/a'},{url:'https://парк.пример.рф/b'},
      {url:'https://ложныйпример.рф/c'},{url:'https://пример.рф.attacker.ru/d'}]}}
    if(rateLimit && route.id===local)return {status:429,retryAfterSeconds:600}
    return {status:200,data:{results:[{title:query,url:'https://example.test/a',excerpt:'Текст',date:null}]}}
  }
  const run=(query,actor=first,options={})=>runSourceSearch(db,actor,{organization:'parks',action:'search',query,allowExternal:true,...options},{env:{},transport})
  assert.equal((await run('лес',first,{allowExternal:false})).status,403)
  assert.equal((await run('лес',first,{organization:'ministry'})).status,403)
  assert.equal((await run(' ')).status,422)
  assert.equal(calls.length,0)
  assert.equal((await run('лес')).data.provider,'exa')
  assert.deepEqual(calls.map(c=>c[1]),[local,backup])
  assert.equal((await run(' лес ')).status,200)
  assert.equal(calls.length,2)
  assert.equal((await run('лес',second)).status,200)
  assert.equal(calls.length,3)
  await pool.query('UPDATE free_ai_providers SET revision=revision+1 WHERE id=$1',[backup])
  assert.equal((await run('лес')).status,200)
  assert.equal(calls.length,4)
  await pool.query("UPDATE free_ai_providers SET request_limit=1 WHERE id=$1",[backup])
  const waiting=await run('степь')
  assert.equal(waiting.status,429)
  assert.equal(waiting.defer,true)
  assert.ok(waiting.retryAt instanceof Date && waiting.retryAt.getTime()>Date.now()+500000)
  assert.equal(calls.length,4)
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=$1',[randomUUID()])
  const stopped=await run('степь')
  assert.equal(stopped.status,503)
  assert.equal(stopped.defer,undefined)
  assert.equal(calls.length,4)
  await pool.query('UPDATE restore_delivery_guard SET recovery_id=NULL')
  await pool.query('UPDATE free_ai_providers SET cooldown_until=NULL WHERE id=$1',[local])
  rateLimit=false
  assert.equal((await run('степь')).data.provider,'searxng')
  assert.equal(calls.length,5)
  for(const site of ['localhost','test.local','x.internal','home.arpa','127.0.0.1','127.1','[::1]','https://park.ru','park.ru/path','park.ru:80','park.ru@evil.ru','bad..ru']){
    assert.equal((await run('лес',first,{site})).status,422,site)
  }
  assert.equal((await run('a'.repeat(498),first,{site:'пример.рф'})).status,422)
  assert.equal(calls.length,5)
  const scoped=await run(' лес ',first,{site:'ПРИМЕР.РФ'})
  assert.deepEqual(scoped.data.results.map(row=>row.url),['https://пример.рф/a','https://парк.пример.рф/b'])
  const phrase='лес site:xn--e1afmkfd.xn--p1ai'
  assert.equal(calls.at(-1)[0],phrase)
  assert.equal((await run(phrase)).data.results.length,4)
  assert.equal((await run('лес',first,{site:'пример.рф'})).data.results.length,2)
  assert.equal(calls.length,7)
  const imageOptions={action:'image-search'}
  assert.equal((await run('степь',first,imageOptions)).status,503)
  await pool.query("INSERT INTO free_ai_routes VALUES($1,'image-search','default',0,true,true)",[local])
  assert.equal((await run('степь',first,{...imageOptions,allowExternal:false})).status,403)
  const image=await run('степь',first,imageOptions)
  assert.deepEqual(image.data,{provider:'searxng',results:[{title:'степь',url:'https://source.example/a',imageUrl:'https://cdn.example/a.jpg',author:'Фотограф',terms:'Указание авторства'}]})
  assert.equal((await run('степь',first,imageOptions)).data.results[0].author,'Фотограф')
  assert.equal((await run('степь')).data.results[0].excerpt,'Текст')
  assert.equal(calls.length,8)
  await pool.query("UPDATE free_ai_providers SET cooldown_until=now()+interval '20 minutes' WHERE id=$1",[local])
  const imageWait=await run('гора',first,imageOptions)
  assert.equal(imageWait.status,429)
  assert.equal(imageWait.defer,true)
  assert.ok(imageWait.retryAt>Date.now())
  const imageReservations=await pool.query("SELECT id FROM free_ai_reservations WHERE operation='image-search'")
  assert.equal(imageReservations.rowCount,1)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM ai_result_cache WHERE result->>'kind'='image-search'")).rows[0].n,1)
  await pool.query("INSERT INTO editorial_settings(org_id,kind,scope,revision,value,changed_by) VALUES('parks','profile','',1,$1,$2)",[JSON.stringify({externalSearch:'deny'}),first.id])
  assert.equal((await run('policy-denied')).status,403)
  assert.equal(calls.length,8)
  await pool.query("DELETE FROM editorial_settings WHERE org_id='parks' AND kind='profile'")
  await pool.query("DELETE FROM memberships WHERE user_id=$1",[first.id])
  assert.equal((await run('степь')).status,403)
  assert.equal(calls.length,8)
})
