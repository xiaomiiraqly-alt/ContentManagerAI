import {editorStep,editorTools} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID, createHash} from 'node:crypto'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'

async function localPort() {
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('Редактор ищет фотографии с согласия, выбирает отложенный результат и проверяет атрибуцию вручную',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'image-reference-ui-')),password=randomUUID()
  const port=await localPort()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  const server=spawn(process.execPath,['server/app.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,
    DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',HOST:'127.0.0.1',PORT:String(httpPort),
    FILE_ROOT:join(dir,'files'),BOOTSTRAP_KEY:randomUUID(),COOKIE_SECURE:'false'}})
  let log=''
  server.stderr.on('data',chunk=>{log=(log+chunk.toString()).slice(-4000)})
  t.after(async()=>{
    if(server.exitCode===null && server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await closePool();await pg.stop()
  })
  let ready=false
  for(let i=0;i<120 && !ready && server.exitCode===null;i++){
    try{ready=(await fetch(url+'/api/health')).ok}catch{}
    if(!ready)await delay(150)
  }
  assert.ok(ready,log.replaceAll(password,'***'))
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  async function login(role) {
    const id=randomUUID(),token=randomUUID()
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,'parks',$2)",[id,role])
    await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),id])
    const context=await browser.newContext()
    await context.addCookies([{name:'session',value:token,url,httpOnly:true,sameSite:'Lax'}])
    const page=await context.newPage()
    page.setDefaultTimeout(9000)
    return page
  }

  const page=await login('editor'),job=randomUUID(),requests=[],external=[]
  const phrase='Зимующие птицы', row={title:'Птица зимой',url:'https://example.org/photo',imageUrl:'https://example.org/photo.jpg',author:'',terms:''}
  const result={provider:'Тестовый поиск',results:[row]}
  await page.route('https://**',route=>{external.push(route.request().url());return route.abort()})
  await page.route('**/api/organizations/parks/image-search',async route=>{
    requests.push(route.request().postDataJSON())
    await route.fulfill(requests.length===1 ? {json:result} : {status:202,json:{deferred:true,id:job}})
  })
  let finished=false
  await page.route('**/api/organizations/parks/deferred-ai?action=image-search',route=>route.fulfill({
    json:[{id:job,title:phrase,action:'image-search',state:finished?'done':'waiting',created_at:new Date().toISOString()}],
  }))
  await page.route('**/api/organizations/parks/deferred-ai/'+job,route=>route.fulfill({json:{state:'done',result}}))
  await page.goto(url)
  await page.getByRole('button',{name:'Новый пост',exact:true}).click()
  const dialog=page.locator('.post-editor'),title='Черновик с фотоссылкой'
  await dialog.getByLabel('Заголовок',{exact:true}).fill(title)
  await dialog.getByLabel('Текст поста',{exact:true}).fill('Внутренний текст редакции')
  await editorTools(page)
  await dialog.getByText('Допуск к обработке и публикации',{exact:true}).click()
  await dialog.getByLabel('Допустимая обработка').selectOption('public')
  await editorStep(page,'Материалы')
  await dialog.getByText('Фотографии и права · 0',{exact:true}).click()
  const query=dialog.getByLabel('Фраза для поиска фотографий'),consent=dialog.getByLabel(/Эта поисковая фраза общедоступна/)
  const search=dialog.getByRole('button',{name:'Найти фотографии'})
  await expect(query).toHaveValue('')
  await query.fill(phrase);await expect(search).toBeDisabled()
  await consent.check();await search.click()
  await expect(dialog.getByRole('link',{name:'Открыть изображение'})).toHaveAttribute('href',row.imageUrl)
  await expect(consent).not.toBeChecked()
  await consent.check();await search.click()
  const history=dialog.locator('details').filter({has:page.locator('summary').filter({hasText:'Мои отложенные поиски фотографий'})}).last()
  await expect(history.getByText(/Поиск фотографий · Ожидает/)).toBeVisible()
  finished=true;await history.getByRole('button',{name:'Обновить очередь'}).click()
  await history.getByRole('button',{name:'Открыть ответ'}).click()
  await history.getByRole('button',{name:'Выбрать фотографию'}).click()
  const form=dialog.getByRole('group',{name:'Атрибуция фотографии'})
  const verified=form.getByLabel(/Я проверил автора/)
  await expect(verified).toBeDisabled()
  await form.getByLabel('Автор фотографии').fill('Наблюдатель')
  await form.getByLabel('Условия использования',{exact:true}).fill('Разрешение автора')
  await expect(verified).not.toBeChecked();await verified.check()
  await form.getByLabel('Название фотографии').fill('Зимующая птица')
  await expect(verified).not.toBeChecked();await verified.check()
  async function save(expectedVerification) {
    const pending=page.waitForResponse(response=>response.url().includes('/api/posts/') && response.request().method()==='PUT' &&
      response.request().postDataJSON().imageReferences?.[0]?.verified===expectedVerification)
    await form.getByRole('button',{name:'Сохранить атрибуцию'}).click()
    const saved=await pending
    assert.equal(saved.status(),200,await saved.text())
    const body=saved.request().postDataJSON()
    assert.ok(!body.image && !body.imageAssetId)
    return body.imageReferences[0]
  }
  const link=await save(true)
  assert.equal(link.imageUrl,row.imageUrl)
  await dialog.getByRole('button',{name:'Редактировать атрибуцию'}).click()
  await form.getByLabel('Условия использования',{exact:true}).fill('Требуется новое согласование')
  await expect(verified).not.toBeChecked()
  assert.equal((await save(false)).id,link.id)
  await expect(dialog.getByText(/Права требуют проверки/)).toBeVisible()
  await dialog.getByRole('button',{name:'Редактировать атрибуцию'}).click()
  await verified.check()
  await save(true)
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=24;canvas.height=16
    canvas.getContext('2d').fillRect(0,0,24,16)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const uploaded=page.waitForResponse(response=>response.url()===url+'/api/assets' && response.request().method()==='POST')
  const persisted=page.waitForResponse(response=>response.url().includes('/api/posts/') && response.request().method()==='PUT' &&
    Boolean(response.request().postDataJSON().imageAssetId))
  await dialog.locator('input[type=file][accept*=avif]').setInputFiles({name:'original.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  const firstOriginal=await uploaded
  assert.equal(firstOriginal.status(),200)
  const {id:assetId}=await firstOriginal.json()
  const savedPost=await persisted
  assert.equal(savedPost.status(),200,await savedPost.text())
  assert.equal(savedPost.request().postDataJSON().imageAssetId,assetId)
  const materialUrl=savedPost.url(),rightsUrl=url+'/api/assets/'+assetId+'/rights'
  const headers={'x-editor-request':'1'}
  const other=await page.request.post(url+'/api/assets',{headers,data:{org:'parks',name:'other.png',base64:png}})
  assert.equal(other.status(),200)
  const otherAsset=(await other.json()).id
  assert.notEqual(assetId,otherAsset)
  const rights=dialog.locator('details').filter({has:page.locator('summary').filter({hasText:'Автор и права на оригинал'})})
  await rights.locator(':scope > summary').click()
  await rights.getByRole('combobox').selectOption(link.id)
  await rights.getByRole('button',{name:'Перенести сведения в форму'}).click()
  await expect(rights.getByLabel('Автор',{exact:true})).toHaveValue('Наблюдатель')
  await expect(rights.getByLabel(/Источник \(ссылка/)).toHaveValue(row.url)
  const rightsCheck=rights.getByLabel(/Я проверил авторство/)
  await expect(rightsCheck).not.toBeChecked()
  assert.equal((await (await page.request.get(rightsUrl)).json()).verified,false)
  await rightsCheck.check()
  const savedRights=page.waitForResponse(response=>response.url()===rightsUrl && response.request().method()==='PUT')
  await rights.getByRole('button',{name:'Сохранить сведения об оригинале'}).click()
  assert.equal((await savedRights).status(),200)
  const storedRights=await (await page.request.get(rightsUrl)).json()
  assert.equal(storedRights.verified,true)
  assert.equal(storedRights.author,'Наблюдатель')
  assert.equal(storedRights.source,row.url)
  assert.equal(storedRights.terms,'Требуется новое согласование')
  assert.equal((await (await page.request.get(url+'/api/assets/'+otherAsset+'/rights')).json()).verified,false)

  let metadataCalls=0
  await page.route('**/api/assets/'+assetId+'/photo-credits',async route=>{
    assert.equal(route.request().method(),'POST')
    assert.deepEqual(route.request().postDataJSON(),{})
    metadataCalls++
    if(metadataCalls===1)return route.fulfill({status:503,json:{error:'Инструмент чтения метаданных недоступен'}})
    if(metadataCalls===2)return route.fulfill({json:{author:'',source:'',terms:'',sourceDate:'',fromCache:false}})
    return route.fulfill({json:{author:'Автор из файла',source:'',terms:'',sourceDate:'2026-03-01',fromCache:true}})
  })
  const readMetadata=rights.getByRole('button',{name:'Прочитать метаданные файла'})
  await readMetadata.click()
  await expect(rights.getByRole('alert')).toHaveText('Инструмент чтения метаданных недоступен')
  await readMetadata.click()
  await expect(rights.getByText(/В метаданных файла сведения.*не найдены/)).toBeVisible()
  await readMetadata.click()
  await expect(rights.getByText('Данные предыдущего чтения этого файла.')).toBeVisible()
  await expect(rights.getByLabel('Автор',{exact:true})).toHaveValue('Наблюдатель')
  await expect(rightsCheck).toBeChecked()
  await rights.getByRole('button',{name:'Перенести метаданные в форму'}).click()
  await expect(rightsCheck).not.toBeChecked()
  await expect(rights.getByLabel('Автор',{exact:true})).toHaveValue('Автор из файла')
  await expect(rights.getByLabel('Дата источника',{exact:true})).toHaveValue('2026-03-01')
  await expect(rights.getByRole('textbox',{name:/^Условия использования/})).toHaveValue(storedRights.terms)
  await expect(rights.getByLabel(/Источник \(ссылка/)).toHaveValue(storedRights.source)
  assert.deepEqual((await (await page.request.get(rightsUrl)).json()),storedRights)
  const metadataSave=page.waitForResponse(response=>response.url()===rightsUrl && response.request().method()==='PUT')
  await rights.getByRole('button',{name:'Сохранить сведения об оригинале'}).click()
  assert.equal((await metadataSave).status(),200)
  const metadataRights=await (await page.request.get(rightsUrl)).json()
  assert.equal(metadataRights.verified,false)
  assert.equal(metadataRights.author,'Автор из файла')
  assert.equal(metadataCalls,3)

  const viewer=await login('viewer')
  const visible=await viewer.request.get(materialUrl)
  assert.equal(visible.status(),200)
  const originalPost=await visible.json()
  const deniedSave=await viewer.request.put(materialUrl,{headers,data:{...originalPost,title:'Чужая правка'}})
  assert.equal(deniedSave.status(),403,await deniedSave.text())
  const deniedDelete=await viewer.request.delete(materialUrl+'?revision='+originalPost.revision,{headers})
  assert.equal(deniedDelete.status(),403,await deniedDelete.text())
  const deniedUpload=await viewer.request.post(url+'/api/assets',{headers,data:{org:'parks',name:'blocked.png',base64:png}})
  assert.equal(deniedUpload.status(),403,await deniedUpload.text())
  const unchanged=await viewer.request.get(materialUrl)
  assert.equal(unchanged.status(),200)
  assert.equal((await unchanged.json()).title,title)
  const materialId=(await pool.query('SELECT id FROM materials WHERE title=$1',[title])).rows[0].id
  assert.deepEqual(requests,[{query:phrase,allowExternal:true,materialId},{query:phrase,allowExternal:true,materialId}])
  assert.deepEqual(external,[])
})
