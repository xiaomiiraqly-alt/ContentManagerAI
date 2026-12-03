import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {launchTestBrowser} from './test-browser.mjs'
import {reserveFreeAiRoute} from '../server/free-ai-providers.mjs'
import {registerApiConnections} from '../server/api-connections.mjs'
import {effectiveRoutes} from '../server/intake-bot-settings.mjs'

test('владелец управляет внешними API с работающими API и воркером, без ключей в окружении',async t=>{
  const {request,actor,pool,org,prefix,root,url}=await temporaryEditorialApi(t,{CONTENT_SECRET_MASTER_KEY:'',ROTATABLE_SECRET_ALIASES:'',PUBLIC_HOST:'panel.example.test'})
  const db=drizzle(pool),env={FILE_ROOT:root},provider=randomUUID(),base='/ai/providers/'+provider
  const connection='/connections/telegram',bot=connection+'/telegram'
  const token1='12345:fixture_first_BotFather_token',token2='67890:fixture_next_BotFather_token'
  await request(connection,'GET',null,403)
  await request(bot,'PUT',{token:token1,revision:0},403)
  await pool.query("INSERT INTO memberships VALUES ($1,'ministry','admin')",[actor])
  const input={name:'Проверочный API',kind:'openai-compatible',keyAlias:'',local:false,enabled:true,freeConfirmed:true,revision:0,
    baseUrl:'https://models.example.test/v1',requestLimit:12,windowSeconds:86400,
    routes:[{operation:'generate',model:'test-free',priority:1,allowExternal:true,freeConfirmed:true}]}
  const access={origin:'https://models.example.test',key:'fake-editorial-key-one'}
  await request(base,'PUT',{...input,apiAccess:{...access,origin:'https://wrong.example.test'}},422)
  const saved=await request(base,'PUT',{...input,apiAccess:access})
  assert.equal((await readFile(join(root,'.api-keys','master.key'))).length,32)
  const cipher=(await pool.query('SELECT api_access FROM free_ai_providers WHERE id=$1',[provider])).rows[0].api_access
  assert.equal(cipher.encrypted.source,'file')
  assert.ok(!JSON.stringify(cipher).includes(access.key))
  const list=await request('/ai/providers')
  assert.equal(list.providers[0].keyConfigured,true)
  assert.equal(list.providers[0].originApproved,true)
  assert.ok(!JSON.stringify(list).includes(access.key))
  assert.ok(!JSON.stringify(list).includes(cipher.encrypted.bytes))
  const reserve=revision=>reserveFreeAiRoute(db,{actor,org,operation:'generate',id:provider,model:'test-free',revision,env})
  assert.equal((await reserve(saved.revision)).route.apiKey,access.key)
  const replacement='fake-editorial-key-two'
  const changed=await request(base,'PUT',{...input,revision:saved.revision,apiAccess:{...access,key:replacement}})
  assert.equal((await reserve(saved.revision)).reason,'changed')
  assert.equal((await reserve(changed.revision)).route.apiKey,replacement)
  const moved=await request(base,'PUT',{...input,revision:changed.revision,baseUrl:'https://new.example.test/v1'})
  assert.equal((await reserve(moved.revision)).reason,'policy')
  const movedList=await request('/ai/providers')
  assert.equal(movedList.providers[0].keyConfigured,false)
  const off=await request(base,'PUT',{...input,revision:moved.revision,disconnectApi:true})
  assert.equal((await reserve(off.revision)).reason,'disabled')

  const panel=await request(connection),target='https://panel.example.test/api/intake-bots/telegram'
  assert.equal(panel.target,target)
  assert.deepEqual(panel.accounts,[{alias:'telegram',revision:0,configured:false,webhookUrl:''}])
  await request(bot,'PUT',{token:'invalid',revision:0},422)
  const first=await request(bot,'PUT',{token:token1,revision:0})
  await request(prefix+'/intake-bot-settings','PUT',{provider:'telegram',chat:'-1001',credential:'telegram',enabled:true,revision:0})
  const active=async()=>(await effectiveRoutes(db,env,org,'telegram','-1001'))[0]
  const before=await active()
  assert.equal(before.token,token1)
  const receive=async(secret,id)=>fetch(url+'/api/intake-bots/telegram',{method:'POST',
    headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},
    body:JSON.stringify({message:{chat:{id:-1001},message_id:id,text:'Тестовое сообщение '+id}})})
  assert.equal((await (await receive(before.secret,1)).json()).accepted,true)
  const next=await request(bot,'PUT',{token:token2,revision:first.revision})
  const after=await active()
  assert.equal(after.token,token2)
  assert.notEqual(after.secret,before.secret)
  assert.equal((await receive(before.secret,2)).status,403)
  assert.equal((await (await receive(after.secret,2)).json()).accepted,true)
  const stored=await pool.query('SELECT encrypted FROM intake_api_credentials')
  for(const sensitive of [token1,token2,after.secret]){
    assert.ok(!JSON.stringify(stored.rows).includes(sensitive))
    assert.ok(!JSON.stringify(await request(connection)).includes(sensitive))
  }
  const mock=Fastify(),calls=[]
  t.after(()=>mock.close())
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
  let confirm=true
  registerApiConnections(mock,db,async()=>({id:actor}),fail,{...env,PUBLIC_HOST:'panel.example.test'},async(url,options)=>{
    calls.push({url,options});return {ok:true,json:async()=>({ok:confirm,result:confirm})}
  })
  const webhook=(revision,url=target,origin='https://panel.example.test')=>mock.inject({method:'POST',url:'/api'+bot+'/webhook',
    headers:{host:'panel.example.test',origin},payload:{url,revision}})
  assert.equal((await webhook(first.revision)).statusCode,409)
  assert.equal((await webhook(next.revision,'https://elsewhere.example.test/api/intake-bots/telegram')).statusCode,422)
  assert.equal((await webhook(next.revision,target,'https://elsewhere.example.test')).statusCode,422)
  assert.equal(calls.length,0)
  confirm=false
  const rejected=await webhook(next.revision)
  assert.equal(rejected.statusCode,502)
  assert.ok(!rejected.body.includes(token2))
  assert.deepEqual((await request(connection)).accounts[0],next)
  confirm=true
  const registration=await webhook(next.revision)
  assert.equal(registration.statusCode,200)
  assert.ok(!registration.body.includes(after.secret))
  assert.equal(calls[1].url,'https://api.telegram.org/bot'+token2+'/setWebhook')
  assert.deepEqual(JSON.parse(calls[1].options.body),{url:target,allowed_updates:['message','channel_post'],drop_pending_updates:false,secret_token:after.secret})
  assert.equal((await request(connection)).accounts[0].webhookUrl,target)
  await request(bot,'DELETE',{revision:registration.json().revision})
  assert.equal(await active(),undefined)
  assert.equal((await receive(after.secret,3)).status,403)
  assert.equal((await request(connection)).accounts[0].configured,false)
  await pool.query('UPDATE memberships SET delegated_admin=true WHERE user_id=$1',[actor])
  await request(connection,'GET',null,403)
  await request(bot,'PUT',{token:token2,revision:0},403)
  await request(base,'PUT',{...input,revision:off.revision,apiAccess:access},403)
})

test('в мобильной панели владелец добавляет API и Telegram, секрет очищается после сохранения',async t=>{
  const {actor,pool,url,cookie,request}=await temporaryEditorialApi(t,{CONTENT_SECRET_MASTER_KEY:'',ROTATABLE_SECRET_ALIASES:'',PUBLIC_HOST:'panel.example.test'})
  await pool.query("INSERT INTO memberships VALUES ($1,'ministry','admin')",[actor])
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:820}})
  await page.context().addCookies([{name:'session',value:cookie,url}])
  await page.goto(url+'/#settings')
  await page.getByRole('link',{name:'API и подключения'}).click()
  await page.getByRole('button',{name:'Добавить API'}).click()
  await page.getByLabel('Название',{exact:true}).fill('Совместимый API')
  await page.getByLabel('Адрес API',{exact:true}).fill('https://models.example.test/v1')
  await page.getByLabel('Ключ API',{exact:true}).fill('fake-ui-provider-secret')
  await page.getByRole('checkbox',{name:/Разрешаю панели/}).check()
  await page.getByRole('button',{name:'Сохранить подключение'}).click()
  await page.getByRole('heading',{name:'Совместимый API'}).waitFor()
  assert.equal((await request('/ai/providers')).providers[0].keyConfigured,true)
  await page.getByRole('button',{name:'Настроить Совместимый API'}).click()
  assert.equal(await page.getByLabel('Ключ API',{exact:true}).inputValue(),'')
  await page.getByRole('button',{name:'Закрыть форму'}).click()
  await page.getByRole('navigation',{name:'Тип подключения'}).getByRole('link',{name:'Telegram'}).click()
  await page.getByLabel('Токен бота',{exact:true}).fill('12345:fixture_ui_BotFather_token')
  await page.getByRole('button',{name:'Сохранить токен'}).click()
  const replacement=page.getByLabel('Новый токен бота',{exact:true})
  await replacement.waitFor()
  assert.equal(await replacement.inputValue(),'')
  assert.equal((await request('/connections/telegram')).accounts[0].configured,true)
  assert.ok(await page.getByRole('button',{name:'Зарегистрировать адрес в Telegram'}).isEnabled())
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.getByRole('button',{name:'Отключить бота'}).click()
  await page.getByRole('button',{name:'Удалить токен из панели'}).click()
  await page.getByLabel('Токен бота',{exact:true}).waitFor()
  assert.equal((await request('/connections/telegram')).accounts[0].configured,false)
})
