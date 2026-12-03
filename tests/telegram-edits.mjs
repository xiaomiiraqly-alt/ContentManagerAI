import {openPublication} from './editor-sections.mjs'
import Fastify from 'fastify'
import assert from 'node:assert/strict'
import {registerPlacementEdits} from '../server/placement-edits.mjs'

export async function verifyTelegramEdits(page,url,path,db,pool){
  const actor=(await pool.query("SELECT id FROM users WHERE login='testadmin'")).rows[0]
  const env={EDIT_TELEGRAM_ENABLED_PARKS:'true',TELEGRAM_TARGET_PARKS:'-100111',TELEGRAM_TOKEN_PARKS:'fixture'}
  const app=Fastify()
  let calls=0
  registerPlacementEdits(app,db,async()=>actor,(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},env,async(endpoint,options)=>{
    calls++
    assert.equal(endpoint,'https://api.telegram.org/botfixture/editMessageText')
    const body=JSON.parse(options.body)
    if(calls===2)throw new Error('test timeout')
    if(calls===3)return Response.json({ok:false,error_code:403},{status:403})
    assert.deepEqual(body,{chat_id:'-100111',message_id:123,text:'🌿 Дата уточнена',entities:[{type:'bold',offset:3,length:4}]})
    return Response.json({ok:true,result:{chat:{id:-100111},message_id:123,text:body.text,entities:body.entities}})
  })
  const route=new URL(path).pathname+'/placement-edits'
  const headers={'x-editor-request':'1'},payload={channel:'parks-telegram',revision:1,edition:0}
  const submit=(suffix,extra)=>app.inject({method:'POST',url:route+suffix,payload:{...payload,...extra}})
  try{
    assert.equal((await submit('',{body:'🌿 **Дата** уточнена'})).statusCode,200)
    assert.equal((await page.request.post(url+route+'/send',{headers,data:{...payload,edition:1}})).status(),409)
    await pool.query('UPDATE delivery_control SET paused=true')
    assert.equal((await submit('/send',{edition:1})).statusCode,409)
    await pool.query('UPDATE delivery_control SET paused=false')
    const results=await Promise.all([submit('/send',{edition:1}),submit('/send',{edition:1})])
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409],results.map(r=>r.body).join(' '))
    assert.equal(results.find(r=>r.statusCode===200).json().state,'confirmed')
    assert.equal(calls,1)
    assert.equal((await submit('',{edition:1,body:'Повторное уточнение'})).statusCode,200)
    assert.equal((await submit('/send',{edition:2})).json().state,'unknown')
    assert.equal((await submit('/send',{edition:2})).statusCode,409)
    assert.equal(calls,2)
    await openPublication(page,url,'Доставка по ответу Telegram')
    await page.getByText('Правки опубликованного текста',{exact:true}).click()
    const history=page.getByRole('region',{name:'Telegram · версия 1',exact:true})
    await history.getByText(/Подтверждена Telegram/).first().waitFor()
    await history.getByText(/Требуется сверка в канале/).first().waitFor()
    await history.getByText('Подтвердить изменение в канале').click()
    await history.getByText(/Подтверждена вручную/).first().waitFor()
    const pattern=url+route+'**'
    await page.route(pattern,async browserRoute=>{
      const req=browserRoute.request()
      const response=await app.inject({method:req.method(),url:new URL(req.url()).pathname,payload:req.postDataJSON() ?? undefined})
      await browserRoute.fulfill({status:response.statusCode,contentType:'application/json',body:response.body})
    })
    try{
      await page.getByText('Обновить список правок',{exact:true}).click()
      await history.getByText('Предложить правку').click()
      await history.getByLabel('Новая редакция текста').fill('Новая дата')
      await history.getByText('Сохранить правку',{exact:true}).click()
      await history.getByText('Отправить правку в Telegram').click()
      await history.getByText(/Telegram отклонил запрос/).first().waitFor()
      assert.equal(calls,3)
    }finally{await page.unroute(pattern)}
  }finally{await app.close()}
}
export async function verifyCaptionEdit(page,path,db,pool){
  const actor=(await pool.query("SELECT id FROM users WHERE login='testadmin'")).rows[0]
  const app=Fastify()
  const env={EDIT_TELEGRAM_ENABLED_PARKS:'true',TELEGRAM_TARGET_PARKS:'-100111',TELEGRAM_TOKEN_PARKS:'fixture'}
  let calls=0
  registerPlacementEdits(app,db,async()=>actor,(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},env,async(endpoint,options)=>{
    calls++
    assert.equal(endpoint,'https://api.telegram.org/botfixture/editMessageCaption')
    const body=JSON.parse(options.body)
    assert.equal(body.chat_id,'-100111')
    assert.equal(body.message_id,89)
    assert.deepEqual(Object.keys(body).sort(),['caption','caption_entities','chat_id','message_id'])
    assert.deepEqual(body.caption_entities,[{type:'italic',offset:3,length:4}])
    const media=calls===1?{photo:[{file_id:'test-photo'}]}:{}
    return Response.json({ok:true,result:{...media,chat:{id:-100111},message_id:89,caption:body.caption,caption_entities:body.caption_entities}})
  })
  const route=new URL(path).pathname+'/placement-edits'
  const submit=(suffix,edition,body)=>app.inject({method:'POST',url:route+suffix,payload:{revision:1,channel:'parks-telegram',edition,body}})
  try{
    await page.getByText('Правки опубликованного текста',{exact:true}).click()
    const history=page.getByRole('region',{name:'Telegram · версия 1',exact:true})
    await history.getByText('Предложить правку').click()
    const input=history.getByLabel('Новая подпись вложения')
    assert.equal(await input.inputValue(),'**Лес** сегодня\n\nУтро')
    await input.fill('я'.repeat(1025))
    assert.ok(await history.getByText('Создать ручное задание').isDisabled())
    assert.equal((await submit('',0,'я'.repeat(1025))).statusCode,422)
    const caption='🌿 _Утро_'+'я'.repeat(1018)
    await input.fill(caption)
    await history.getByText('1024 / 1024 для подписи Telegram',{exact:true}).waitFor()
    await history.getByText('Создать ручное задание').click()
    await history.getByText('Подтвердить изменение в канале').waitFor()
    assert.equal((await submit('/send',1)).json().state,'confirmed')
    await page.getByText('Обновить список правок',{exact:true}).click()
    await history.getByText(/Подтверждена Telegram/).first().waitFor()
    assert.equal((await submit('',1,'🌿 _Утро_ снова')).statusCode,200)
    assert.equal((await submit('/send',2)).json().state,'unknown')
    assert.equal((await submit('/send',2)).statusCode,409)
    assert.equal(calls,2)
  }finally{await app.close()}
}
