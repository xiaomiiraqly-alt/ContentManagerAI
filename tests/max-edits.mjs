import Fastify from 'fastify'
import assert from 'node:assert/strict'
import {registerPlacementEdits} from '../server/placement-edits.mjs'

export async function verifyMaxEdits(page,path,db,pool){
  const app=Fastify()
  const actor=(await pool.query("SELECT id FROM users WHERE login='testadmin'")).rows[0]
  const env={EDIT_MAX_ENABLED_PARKS:'true',MAX_TARGET_PARKS:'-23456',MAX_TOKEN_PARKS:'fixture'}
  const route=new URL(path).pathname+'/placement-edits'
  let writes=0,text='Отчёт\n\nПодпись',markup=[{type:'strong',from:0,length:5}],chat=-23456
  const files=[{type:'image',payload:{photo_id:23}},{type:'video',payload:{token:'video-token'}}]
  registerPlacementEdits(app,db,async()=>actor,(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},env,async(endpoint,options)=>{
    assert.equal(options.headers.Authorization,'fixture')
    if(options.method==='PUT'){
      assert.equal(endpoint,'https://platform-api2.max.ru/messages?message_id=mid.media.1')
      const body=JSON.parse(options.body)
      writes++
      if(writes===1){
        assert.deepEqual(body,{text:'Новый <i>отчёт</i>',format:'html'})
        text='Новый отчёт'
        markup=[{type:'emphasized',from:6,length:5}]
      }else{
        assert.deepEqual(body,{text:'Уточнение'})
        text=body.text
        markup=[]
        files.reverse()
      }
      return Response.json({success:true})
    }
    assert.equal(endpoint,'https://platform-api2.max.ru/messages/mid.media.1')
    return Response.json({recipient:{chat_id:chat,chat_type:'channel'},body:{mid:'mid.media.1',text,markup,attachments:files}})
  })
  const pattern=path+'/placement-edits**'
  await page.route(pattern,async browserRoute=>{
    const req=browserRoute.request()
    const result=await app.inject({url:new URL(req.url()).pathname,method:req.method(),payload:req.postDataJSON() ?? undefined})
    await browserRoute.fulfill({status:result.statusCode,contentType:'application/json',body:result.body})
  })
  try{
    await page.getByText('Правки опубликованного текста',{exact:true}).click()
    const panel=page.getByRole('region',{name:'Макс · версия 1',exact:true})
    await panel.getByText('Предложить правку').click()
    assert.equal(await panel.getByLabel('Новая редакция текста').inputValue(),'**Отчёт**\n\nПодпись')
    await panel.getByLabel('Новая редакция текста').fill('Новый _отчёт_')
    await panel.getByText('Сохранить правку').click()
    await panel.getByText('Отправить правку в Макс').click()
    await panel.getByText(/Подтверждена Макс/).first().waitFor()
    const submit=(suffix,edition,body)=>app.inject({method:'POST',url:route+suffix,payload:{revision:1,channel:'parks-max',edition,body}})
    assert.equal((await submit('',1,'Ручная редакция')).statusCode,200)
    chat=-23457
    assert.equal((await submit('/send',2)).json().state,'rejected')
    assert.equal(writes,1)
    chat=-23456
    text='Ручная редакция'
    markup=[]
    assert.equal((await submit('/confirm',2)).statusCode,200)
    assert.equal((await submit('',2,'Уточнение')).statusCode,200)
    assert.equal((await submit('/send',3)).json().state,'unknown')
    assert.equal((await submit('/send',3)).statusCode,409)
    assert.equal(writes,2)
  }finally{await page.unroute(pattern);await app.close()}
}
