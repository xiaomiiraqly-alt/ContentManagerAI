import {editorialMigration} from './editorial-migration-fixture.mjs'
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
import {registerAiChannelRoutes} from '../server/ai-channel-routes.mjs'
import {registerFreeAiProviders,listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute,recordFreeAiRateLimit} from '../server/free-ai-providers.mjs'

test('реестр проверяет права, бесплатность, область ключа и атомарно учитывает окна квот',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:await mkdtemp(join(tmpdir(),'cm-free-routes-')),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  for(const name of ['001','064','144'])await pool.query(await readFile(new URL('../server/'+name+'.sql',import.meta.url),'utf8'))
  await editorialMigration(pool,['memberships','free_ai_providers','free_ai_reservations'])
  const actors={}
  for(const [role,org] of [['admin','parks'],['editor','parks'],['other','ministry']]){
    const id=randomUUID();actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,org,role==='other'?'admin':role])
  }
  const env={OTHER_SECRET:'unrelated secret'}
  registerFreeAiProviders(app,db,async req=>({id:actors[req.headers.actor]}),(code,message)=>{throw Object.assign(new Error(message),{statusCode:code})},env)
  registerAiChannelRoutes(app,db,async req=>({id:actors[req.headers.actor]}),(code,message)=>{throw Object.assign(new Error(message),{statusCode:code})})
  const base='/api/organizations/parks/free-ai-providers'
  async function req(method,endpoint,payload,status=200,actor='admin'){
    const res=await app.inject({method,url:endpoint,headers:{actor},payload})
    assert.equal(res.statusCode,status,res.body)
    return res.json()
  }
  const common={org:'parks',actor:actors.editor,operation:'generate',env}
  const list=()=>listFreeAiRoutes(db,common)
  const reserve=(route,tx=db)=>reserveFreeAiRoute(tx,{...common,id:route.id,revision:route.revision,model:route.model})
  const mapping={operation:'generate',model:'test-free',priority:10,allowExternal:true,freeConfirmed:true}
  const gateway=randomUUID(),local=randomUUID()
  const config={revision:0,name:'Совместимый API',kind:'openai-compatible',baseUrl:'https://example.test/v1',local:false,enabled:true,
    freeConfirmed:true,keyAlias:'OTHER_SECRET',requestLimit:2,windowSeconds:3600,routes:[mapping]}
  await req('GET',base,undefined,403,'editor')
  await req('PUT',base+'/'+gateway,config,403,'other')
  assert.deepEqual(await list(),{configured:false,operationConfigured:false,routes:[]})
  await req('PUT',base+'/'+gateway,{...config,keyAlias:'../../.env'},422)
  const binding=await req('PUT',base+'/'+gateway,config)
  assert.ok(binding.keyRef.startsWith('AI_GATEWAY_KEY_'))
  assert.ok(binding.originRef.startsWith('AI_GATEWAY_ORIGIN_'))
  assert.equal((await list()).routes.length,0)
  env[binding.keyRef]='test-key-at-source'
  env[binding.originRef]='https://wrong.test'
  assert.equal((await list()).routes.length,0)
  env[binding.originRef]='https://example.test'
  const localConfig={...config,name:'Локальная',kind:'ollama',baseUrl:'http://127.0.0.1:11434/v1',local:true,freeConfirmed:false,keyAlias:'',
    requestLimit:1,routes:[{...mapping,model:'local-model',priority:9999,freeConfirmed:false,allowExternal:false}]}
  await req('PUT',base+'/'+local,{...localConfig,baseUrl:'https://example.test'},422)
  await req('PUT',base+'/'+local,localConfig)
  const inventory=await req('GET',base)
  assert.equal(inventory.freeOnly,true)
  assert.ok(!JSON.stringify(inventory).includes(env[binding.keyRef]))
  assert.ok(!JSON.stringify(inventory).includes(env.OTHER_SECRET))
  assert.equal(inventory.providers.find(p=>p.id===gateway).originApproved,true)
  const first=(await list()).routes
  assert.deepEqual(first.map(p=>p.id),[local,gateway])
  await assert.rejects(db.transaction(async tx=>{assert.equal((await reserve(first[0],tx)).ok,true);throw Error('откат')}),/откат/)
  const competing=await Promise.all(Array.from({length:6},()=>reserve(first[0])))
  assert.equal(competing.filter(r=>r.ok).length,1)
  assert.ok(competing.filter(r=>!r.ok).every(r=>r.reason==='quota'&&r.retryAt))
  assert.equal((await list()).routes[0].id,gateway)
  const used=await reserve(first[1])
  assert.equal(used.route.apiKey,env[binding.keyRef])
  assert.equal(used.route.allowedOrigin,'https://example.test')
  await recordFreeAiRateLimit(db,{org:'parks',id:gateway,revision:1,retryAfterSeconds:600})
  assert.equal((await reserve(first[1])).reason,'quota')
  const capped=(await req('GET',base)).providers.find(p=>p.id===gateway)
  assert.equal(capped.used,1)
  assert.ok(capped.exhausted && capped.cooldownUntil && Date.parse(capped.resetsAt)>Date.now()+500000)
  await pool.query("UPDATE free_ai_providers SET cooldown_until=now()-interval '1 minute' WHERE id=$1",[gateway])
  assert.equal((await reserve(first[1])).ok,true)
  assert.equal((await reserve(first[1])).reason,'quota')
  await pool.query("UPDATE free_ai_reservations SET reserved_at=now()-interval '2 hours' WHERE provider_id=$1",[gateway])
  assert.equal((await reserve(first[1])).ok,true)
  await req('PUT',base+'/'+local,{...localConfig,revision:1,routes:[{...mapping,operation:'review',model:'TEST-FREE'}]},422)
  await pool.query("INSERT INTO free_ai_routes(provider_id,operation,model,priority) VALUES($1,'review','test-free',1)",[local])
  assert.equal((await reserve(first[1])).reason,'policy')
  await pool.query("DELETE FROM free_ai_routes WHERE provider_id=$1 AND operation='review'",[local])
  const changed=await req('PUT',base+'/'+gateway,{...config,revision:1,baseUrl:'https://another.test/v1'})
  assert.notEqual(changed.keyRef,binding.keyRef)
  assert.equal((await reserve(first[1])).reason,'changed')
  assert.ok(!(await list()).routes.some(p=>p.id===gateway))
  assert.equal((await req('GET',base)).providers.find(p=>p.id===gateway).keyConfigured,false)
  const limit=await listFreeAiRoutes(db,{...common,operation:'unconfigured'})
  assert.equal(limit.configured,true);assert.equal(limit.operationConfigured,false)
  await req('PUT',base+'/'+gateway,{...config,revision:2,keyAlias:'',routes:[{...mapping,allowExternal:false}]})
  assert.ok(!(await list()).routes.some(p=>p.id===gateway))
  await req('PUT',base+'/'+gateway,{...config,revision:3,keyAlias:'',routes:[{...mapping,freeConfirmed:false}]})
  assert.ok(!(await list()).routes.some(p=>p.id===gateway))
  await req('PUT',base+'/'+gateway,{...config,revision:4,keyAlias:'',freeConfirmed:false})
  assert.ok(!(await list()).routes.some(p=>p.id===gateway))
  await assert.rejects(listFreeAiRoutes(db,{...common,actor:actors.other}),{statusCode:403})
  const searchId=randomUUID(),searchConfig={...config,keyAlias:'',routes:[{...mapping,operation:'image-search'}]}
  await req('PUT',base+'/'+searchId,{...searchConfig,kind:'exa'},422)
  await req('PUT',base+'/'+searchId,{...searchConfig,kind:'groq'},422)
  await req('PUT',base+'/'+searchId,{...searchConfig,kind:'tavily'})
  assert.deepEqual((await listFreeAiRoutes(db,{...common,operation:'image-search'})).routes.map(r=>r.id),[searchId])
  const quotaId=randomUUID(),quotaModel='quota-local-test'
  await req('PUT',base+'/'+quotaId,{...localConfig,baseUrl:'http://127.0.0.1:19802/v1',keyAlias:'',requestLimit:50,
    modelOptions:{temperature:0,outputTokens:20,contextTokens:200,concurrency:1,tokensDay:40},
    routes:[{...mapping,model:quotaModel,freeConfirmed:false,allowExternal:false}]})
  const take=tokens=>reserveFreeAiRoute(db,{...common,id:quotaId,revision:1,model:quotaModel,tokens})
  const one=await take(30)
  assert.equal(one.ok,true)
  assert.equal((await take(5)).reason,'quota')
  await finishFreeAiRoute(db,one,7,{'x-ratelimit-remaining-tokens':'33'})
  assert.equal((await take(34)).reason,'quota')
  const two=await take(33);assert.equal(two.ok,true)
  assert.equal((await req('GET',base)).providers.find(p=>p.id===quotaId).accountSnapshot.limits['x-ratelimit-remaining-tokens'],'33')
  await finishFreeAiRoute(db,two,33)
  assert.equal((await take(1)).reason,'quota')
  const group='Один аккаунт',sharedA=randomUUID(),sharedB=randomUUID(),name='shared-model'
  for(const [id,port] of [[sharedA,19371],[sharedB,19372]])await req('PUT',base+'/'+id,{...localConfig,
    baseUrl:'http://127.0.0.1:'+port+'/v1',requestLimit:20,modelOptions:{quotaAccount:group,requestsDay:4,byModel:{[name]:{temperature:0.3,requestsDay:1}}},
    routes:[{...mapping,model:name},{...mapping,model:'other-group-model'}]})
  const sharedTake=(id,model)=>reserveFreeAiRoute(db,{...common,id,model,revision:1,tokens:10})
  const simultaneous=await Promise.all([sharedTake(sharedA,name),sharedTake(sharedB,name)])
  assert.equal(simultaneous.filter(s=>s.ok).length,1)
  assert.ok(new Date(simultaneous.find(s=>!s.ok).retryAt).getTime()>Date.now()+23*3600000)
  assert.equal(simultaneous.find(s=>s.ok).route.modelOptions.temperature,0.3)
  assert.ok((await sharedTake(sharedB,'other-group-model')).ok)
  const guarded=randomUUID(),freeModel='test/example:free'
  await req('PUT',base+'/'+guarded,{...config,kind:'openrouter',baseUrl:'https://openrouter.ai/api/v1',keyAlias:'',routes:[{...mapping,model:freeModel}]})
  const open=()=>reserveFreeAiRoute(db,{...common,id:guarded,model:freeModel,revision:1})
  const held=await open()
  assert.ok(held.ok)
  await finishFreeAiRoute(db,held,12,null,0.01)
  assert.equal((await open()).reason,'policy')
  assert.equal((await req('GET',base)).providers.find(p=>p.id===guarded).accountSnapshot.positiveChargeUsd,0.01)
  const catalog='/api/ai/providers',channelSettings='/api/organizations/parks/ai-channel-routes'
  await req('GET',catalog,undefined,403)
  await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[actors.admin])
  const primary=randomUUID(),alternate=randomUUID()
  for(const [id,port,model] of [[primary,19401,'shared-primary'],[alternate,19402,'shared-alternate']]){
    await req('PUT',catalog+'/'+id,{...localConfig,baseUrl:'http://127.0.0.1:'+port+'/v1',
      requestLimit:1,routes:[{...mapping,model}]})
  }
  const assignment={channelId:'parks-telegram',operation:'generate',providerId:primary,model:'shared-primary'}
  await req('PUT',channelSettings,assignment)
  await req('PUT',channelSettings,{...assignment,channelId:'ministry-telegram'},404)
  await req('PUT',channelSettings,{...assignment,channelId:'parks-vk',providerId:alternate,model:'shared-alternate'})
  assert.deepEqual((await listFreeAiRoutes(db,{...common,channels:['telegram']})).routes.map(r=>r.id),[primary])
  await assert.rejects(listFreeAiRoutes(db,{...common,channels:['telegram','vk']}),{statusCode:422})
  const sharedRequest={...common,id:primary,revision:1,model:'shared-primary'}
  assert.equal((await reserveFreeAiRoute(db,sharedRequest)).ok,true)
  assert.equal((await reserveFreeAiRoute(db,{...sharedRequest,org:'ministry',actor:actors.other})).reason,'quota')
  await req('DELETE',catalog+'/'+primary,{revision:1})
  assert.deepEqual((await listFreeAiRoutes(db,{...common,channels:['telegram']})).routes,[])
  await req('PUT',channelSettings,{...assignment,providerId:null})
  assert.ok((await listFreeAiRoutes(db,{...common,channels:['telegram']})).routes.some(r=>r.id===alternate))
  await pool.query("UPDATE memberships SET role='viewer' WHERE user_id=$1",[actors.editor])
  await assert.rejects(reserve(first[0]),{statusCode:403})
})
