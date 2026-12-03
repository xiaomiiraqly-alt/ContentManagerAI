import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

export async function verifyEditorSaveReplay(page,url){
  const org=(await (await page.request.get(url+'/api/workspace')).json()).organizations[0].id
  const headers={'x-editor-request':'1'},id=randomUUID(),endpoint=url+'/api/posts/'+id
  const initial={id,title:'Проверка восстановления ответа',body:'До правки',date:'',status:'draft',organization:org,platforms:['telegram']}
  const create={...initial,saveRequestId:randomUUID()}
  const put=data=>page.request.put(endpoint,{headers,data})
  const read=async()=>(await page.request.get(endpoint)).json()
  try{
    assert.equal((await put(create)).status(),200)
    assert.equal((await put(create)).status(),200)
    assert.equal((await put({...create,body:'Другой запрос'})).status(),409)
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «'+initial.title+'»',exact:true}).click()
    const editor=page.locator('.post-editor'),body=editor.getByLabel('Текст поста',{exact:true})
    const lostResponse=page.waitForEvent('requestfailed',{
      predicate:request=>request.method()==='PUT' && request.url()===endpoint,
      timeout:30000,
    })
    await page.route(endpoint,async route=>{
      await route.fetch()
      await route.abort('connectionreset')
    },{times:1})
    await body.fill('Принято сервером')
    await lostResponse
    const saved=await read()
    assert.equal(saved.body,'Принято сервером')
    assert.equal(saved.revision,2)
    await body.fill('Правка после потери ответа')
    await page.reload()
    await editor.waitFor()
    assert.equal(await body.inputValue(),'Правка после потери ответа')
    await editor.getByText('Сохранено на сервере',{exact:true}).waitFor()
    const latest=await read()
    assert.equal(latest.revision,3)
    assert.equal(latest.body,'Правка после потери ответа')
    assert.equal(await editor.getByRole('button',{name:'Сохранить отдельную копию'}).count(),0)
    await editor.getByRole('button',{name:'Закрыть редактор'}).click()
  } finally{
    const latest=await read()
    if(latest.revision)await page.request.delete(endpoint+'?revision='+latest.revision,{headers})
    await page.goto(url)
  }
}
