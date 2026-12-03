import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import Fastify from 'fastify'
import EmbeddedPostgres from 'embedded-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import {migrateOpsDatabase} from './ops-migrations.mjs'
import {testDatabasePool} from './test-database-pool.mjs'
import {registerMediaLibrary} from '../server/media-library.mjs'
import {publicLocation} from '../server/yandex-disk.mjs'

test('ссылки на файл, папку и вложенную папку Яндекс Диска',()=>{
  assert.deepEqual(publicLocation('https://yadi.sk/i/AbC12-3/?utm_source=copy'),{
    key:'https://yadi.sk/i/AbC12-3',prefix:'',url:'https://yadi.sk/i/AbC12-3'})
  assert.equal(publicLocation('https://disk.yandex.ru/d/abc/Мои%20фото').prefix,'/Мои фото')
  for(const value of ['https://example.org/d/key','https://a@disk.yandex.ru/d/key','https://disk.yandex.ru/client/disk','http://disk.yandex.ru/d/key']){
    assert.throws(()=>publicLocation(value),{statusCode:422})
  }
})

test('редактор подключает папку, выбирает файл и импортирует один проверяемый оригинал',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cm-disk-')),root=join(dir,'files'),socket=createServer()
  await mkdir(root)
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const port=socket.address().port
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop();await rm(dir,{recursive:true,force:true})})
  await migrateOpsDatabase(pool)
  const actor=randomUUID(),viewer=randomUUID(),other=randomUUID()
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'disk-editor','fake'),($2,'disk-reader','fake'),($3,'other-org','fake')",[actor,viewer,other])
  await pool.query("INSERT INTO memberships VALUES ($1,'parks','editor'),($2,'parks','viewer'),($3,'ministry','admin')",[actor,viewer,other])
  const testBytes=Buffer.from('Тестовый документ.'),hash=createHash('sha256').update(testBytes).digest('hex')
  const file={name:'Статья.txt',size:testBytes.length,type:'file'},folder={name:'Экспедиция',type:'dir'}
  const cdn='https://s123.storage.yandex.net/test',downloader='https://downloader.disk.yandex.ru/d/file'
  const apiHost='cloud-api.yandex.net',calls=[]
  let mode='ok'
  const fetcher=async(raw,options)=>{
    const url=new URL(raw)
    calls.push(url.href)
    assert.equal(options.redirect,'manual')
    if(url.href===downloader)return new Response(null,{status:302,headers:{Location:mode==='redirect'?'https://other.test/file':cdn}})
    if(url.href===cdn)return new Response(mode==='corrupt'?Buffer.alloc(testBytes.length):testBytes)
    assert.equal(url.hostname,apiHost)
    const path=url.searchParams.get('path')??'/'
    if(url.searchParams.get('public_key')==='https://yadi.sk/d/removed')return new Response(null,{status:404})
    if(url.pathname.endsWith('/download'))return Response.json({href:downloader})
    if(path==='/')return Response.json({type:'dir',name:'Материалы',_embedded:{items:[folder],total:1}})
    if(path==='/Экспедиция')return Response.json({...folder,_embedded:{items:[file],total:1}})
    assert.equal(path,'/Экспедиция/Статья.txt')
    return Response.json({...file,sha256:hash,size:mode==='large'?26*1024*1024:file.size})
  }
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  registerMediaLibrary(app,drizzle(pool),async req=>({id:req.headers.actor??actor}),fail,{root,fetcher})
  const base='/api/organizations/parks/media-library/yandex-disk'
  const call=(method,url,payload,as=actor)=>app.inject({method,url,payload,headers:{actor:as}})
  const link={url:'https://disk.yandex.ru/d/abc'}
  assert.equal((await call('POST',base,link,viewer)).statusCode,403)
  assert.equal(calls.length,0)
  assert.equal((await call('POST',base,{url:'https://yadi.sk/d/removed'})).statusCode,422)
  const connected=await call('POST',base,link)
  assert.equal(connected.statusCode,200,connected.body)
  const data=connected.json(),url=base+'/'+data.source.id
  assert.deepEqual(data.listing.items,[{...folder,path:'/Экспедиция'}])
  assert.equal((await call('POST',base,link)).json().source.id,data.source.id)
  assert.equal((await call('GET',base)).json().sources.length,1)
  assert.equal((await call('GET',url,undefined,other)).statusCode,403)
  assert.equal((await call('GET',url.replace('/parks/','/ministry/'),undefined,other)).statusCode,404)
  const browse=await call('GET',url+'?'+new URLSearchParams({path:'/Экспедиция'}),undefined,viewer)
  const {path}=browse.json().items[0]
  assert.equal(path,'/Экспедиция/Статья.txt')
  assert.equal((await call('POST',url+'/import',{path},viewer)).statusCode,403)
  for(mode of ['large','redirect','corrupt']){
    const failed=await call('POST',url+'/import',{path})
    assert.ok([409,422].includes(failed.statusCode),failed.body)
    assert.deepEqual(await readdir(root),[])
    assert.equal((await pool.query('SELECT id FROM asset_uploads')).rowCount,0)
  }
  mode='ok'
  const results=await Promise.all([call('POST',url+'/import',{path}),call('POST',url+'/import',{path})])
  for(const result of results)assert.equal(result.statusCode,200,result.body)
  const assets=results.map(r=>r.json())
  assert.equal(assets[0].id,assets[1].id)
  assert.deepEqual(assets.map(a=>a.existing).sort(),[false,true])
  assert.equal(assets[0].state,'quarantine')
  assert.deepEqual(await readdir(root),[assets[0].id])
  assert.deepEqual(await readFile(join(root,assets[0].id)),testBytes)
  assert.equal((await call('DELETE',url)).statusCode,200)
  assert.equal((await call('GET',base)).json().sources.length,0)
  assert.equal((await call('GET',base.replace('/yandex-disk','')+'/'+assets[0].id)).json().asset.origin,'external')
})
