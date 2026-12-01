import Fastify from 'fastify'
import assert from 'node:assert/strict'
import {registerPlacementEdits} from '../server/placement-edits.mjs'

export async function verifyVkEdits(page,path,db,pool){
  const app=Fastify()
  const actor=(await pool.query("SELECT id FROM users WHERE login='testadmin'")).rows[0]
  const env={EDIT_VK_ENABLED_PARKS:'true',VK_TARGET_PARKS:'23457',VK_TOKEN_PARKS:'fixture'}
  const route=new URL(path).pathname+'/placement-edits'
  let writes=0,remoteText='Фото и документ VK\n\nОтчёт\n\nПодпись',loseDocument=false
  const files=[{type:'photo',photo:{owner_id:-7,id:10,access_key:'abc'}},{type:'doc',doc:{owner_id:5,id:20}}]
  registerPlacementEdits(app,db,async()=>actor,(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},env,async(endpoint,{body})=>{
    if(endpoint.endsWith('/wall.edit')){
      assert.equal(body.get('owner_id'),'-23457')
      assert.equal(body.get('post_id'),'71')
      assert.equal(body.get('attachments'),'photo-7_10_abc,doc5_20')
      writes++
      remoteText=body.get('message')
      return Response.json({response:{post_id:71}})
    }
    assert.ok(endpoint.endsWith('/wall.getById'))
    assert.equal(body.get('posts'),'-23457_71')
    return Response.json({response:{items:[{owner_id:-23457,id:71,text:remoteText,attachments:loseDocument && writes===2?files.slice(0,1):files}]}})
  })
  const pattern=path+'/placement-edits**'
  await page.route(pattern,async browserRoute=>{
    const req=browserRoute.request()
    const result=await app.inject({url:new URL(req.url()).pathname,method:req.method(),payload:req.postDataJSON() ?? undefined})
    await browserRoute.fulfill({status:result.statusCode,contentType:'application/json',body:result.body})
  })
  try{
    await page.getByText('Правки опубликованного текста',{exact:true}).click()
    const panel=page.getByRole('region',{name:'VK · версия 1',exact:true})
    await panel.getByText('Предложить правку').click()
    assert.equal(await panel.getByLabel('Новая редакция текста').inputValue(),remoteText)
    await panel.getByLabel('Новая редакция текста').fill('Отчёт **обновлён**')
    await panel.getByText('Сохранить правку').click()
    await panel.getByText('Отправить правку в VK').click()
    await panel.getByText(/Подтверждена VK/).first().waitFor()
    assert.equal(remoteText,'Отчёт обновлён')
    assert.equal(writes,1)
    const submit=(suffix,edition,body)=>app.inject({method:'POST',url:route+suffix,payload:{revision:1,channel:'parks-vk',edition,body}})
    assert.equal((await submit('',1,'Вторая редакция')).statusCode,200)
    remoteText='Правка непосредственно в канале'
    assert.equal((await submit('/send',2)).json().state,'rejected')
    assert.equal(writes,1)
    remoteText='Вторая редакция'
    assert.equal((await submit('/confirm',2)).statusCode,200)
    assert.equal((await submit('',2,'Третья редакция')).statusCode,200)
    loseDocument=true
    assert.equal((await submit('/send',3)).json().state,'unknown')
    assert.equal((await submit('/send',3)).statusCode,409)
    assert.equal(writes,2)
  }finally{await page.unroute(pattern);await app.close()}
}
