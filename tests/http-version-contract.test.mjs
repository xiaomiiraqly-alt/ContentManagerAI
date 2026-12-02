import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'

async function port(){
  const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const n=s.address().port
  await new Promise(r=>s.close(r));return n
}
test('полная OpenAPI и условная запись через /v1 с сохранением старого API',async t=>{
  const pgPort=await port(),httpPort=await port(),key=randomUUID(),dir=await mkdtemp(join(tmpdir(),'cm-http-contract-'))
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port:pgPort,user:'postgres',password:key,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  t.after(()=>pg.stop())
  const child=spawn(process.execPath,['server/app.ts'],{env:{...process.env,DATABASE_URL:'postgresql://postgres:'+key+'@127.0.0.1:'+pgPort+'/postgres',FILE_ROOT:join(dir,'files'),BOOTSTRAP_KEY:key,PORT:String(httpPort)}})
  let logs='';child.stdout.on('data',d=>{logs=(logs+d).slice(-6000)});child.stderr.on('data',d=>{logs=(logs+d).slice(-6000)})
  t.after(async()=>{if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}})
  const url='http://127.0.0.1:'+httpPort
  let response
  for(let n=0;n<240;n++){
    if(child.exitCode!==null)throw Error(logs)
    try{response=await fetch(url+'/api/openapi.json');if(response.ok)break}catch{}
    await new Promise(r=>setTimeout(r,250))
  }
  assert.ok(response?.ok,logs)
  const spec=await response.json()
  if(process.env.OPENAPI_FIXTURE_OUT)await writeFile(process.env.OPENAPI_FIXTURE_OUT,JSON.stringify(spec))
  const paths=Object.keys(spec.paths).filter(p=>!p.includes('/v1/'))
  assert.ok(paths.length>200)
  const feed=spec.paths['/api/v1/organizations/{id}/feed-candidates/sources/{source}'].patch
  assert.ok(feed.parameters.some(p=>p.name==='If-Match' && p.required))
  assert.equal(feed.requestBody.content['application/json'].schema.properties.title.maxLength,240)
  assert.ok(feed.responses['200'].content['application/json'])
  const request=(path,method,body,headers={})=>fetch(url+path,{method,headers:{'x-editor-request':'1','Content-Type':'application/json',...headers},body:JSON.stringify(body)})
  const login='operations',password=randomUUID()
  const setup=await request('/api/setup','POST',{login,password,key});assert.ok(setup.ok,await setup.text())
  const signed=await request('/api/session','POST',{login,password})
  const cookie=signed.headers.get('set-cookie').split(';')[0]
  const catalog='/organizations/parks/feed-candidates/sources'
  const created=await request('/api'+catalog,'POST',{title:'Лента',url:'https://example.org/ops'},{cookie});assert.ok(created.ok)
  const {id}=await created.json(),patch={title:'Редакционная лента',group:'',enabled:true},path='/v1'+catalog+'/'+id
  assert.equal((await request(path,'PATCH',patch,{cookie})).status,428)
  const a=await request(path,'PATCH',patch,{cookie,'If-Match':'"1"'});assert.equal(a.status,200,await a.text());assert.equal(a.headers.get('ETag'),'"2"')
  assert.equal((await request(path,'PATCH',patch,{cookie,'If-Match':'"1"'})).status,412)
  assert.equal((await request('/api'+catalog+'/'+id,'PATCH',{...patch,revision:2},{cookie})).status,200)
  const choices=await request(path,'PATCH',patch,{cookie,'If-Match':'"2", "3"'})
  assert.equal(choices.status,200,await choices.text())
  const any=await request(path,'PATCH',patch,{cookie,'If-Match':'*'})
  assert.equal(any.status,200,await any.text())
  assert.equal((await request(path,'PATCH',patch,{cookie,'If-Match':'W/"5"'})).status,412)
  for(const key of paths)for(const operation of Object.values(spec.paths[key])){
    const success=Object.entries(operation.responses).filter(([code])=>/^2/.test(code))
    assert.ok(success.length,key)
    for(const [code,description] of success)if(code!=='204'){
      assert.ok(description.content,key)
      for(const media of Object.values(description.content))assert.ok(Object.keys(media.schema).length,key+' has an empty successful response schema')
    }
  }
})
