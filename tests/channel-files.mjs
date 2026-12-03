import {editorStep} from './editor-sections.mjs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {unzipSync,strFromU8} from 'fflate'
import {testDatabasePool} from './test-database-pool.mjs'
import {scanPass} from '../server/scan-quarantine.mjs'

export async function verifyChannelFiles(page,url,secret,original,fileRoot) {
  const title='Итоги акции'
  const open=async()=>{
    if(await page.locator('.post-editor').isVisible()){
      await page.getByRole('button',{name:'Закрыть редактор',exact:true}).click()
      await page.locator('.post-editor').waitFor({state:'hidden'})
    }
    await page.goto(url+'/#calendar/bank')
    await page.reload()
    await page.getByRole('button',{name:'Открыть пост «'+title+'»',exact:true}).click()
  }
  await open()
  const dialog=page.locator('.post-editor')
  await editorStep(page,'Публикация')
  await dialog.getByRole('button',{name:'Telegram',exact:true}).click()
  const panel=dialog.getByRole('region',{name:'Вложения для Telegram'})
  await editorStep(page,'Материалы')
  await panel.locator(':scope > details > summary').click()
  const input=panel.getByLabel('Добавить файлы для Telegram')
  await input.setInputFiles(['one','two'].map(name=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(name)})))
  await panel.getByLabel('Подпись к файлу 2').fill('Вторая иллюстрация')
  await panel.getByRole('button',{name:'Выше'}).nth(1).click()
  await panel.getByRole('button',{name:'Скачать комплект для Telegram'}).click()
  await panel.getByRole('alert').getByText(/two.txt/).waitFor()
  await dialog.getByRole('button',{name:'Закрыть редактор'}).click()
  await dialog.waitFor({state:'hidden'})
  await open()
  await editorStep(page,'Публикация')
  await dialog.getByRole('button',{name:'Telegram',exact:true}).click()
  await editorStep(page,'Материалы')
  await panel.locator(':scope > details > summary').click()
  assert.equal(await panel.getByLabel('Подпись к файлу 1').inputValue(),'Вторая иллюстрация')
  await editorStep(page,'Публикация')
  const preview=dialog.locator('.network-preview')
  assert.deepEqual(await preview.locator('figure p').allTextContents(),['Скачать вложение · two.txt','Скачать вложение · one.txt'])
  assert.equal(await preview.locator('figcaption').textContent(),'Вторая иллюстрация')
  const posts=await (await page.request.get(url+'/api/posts')).json()
  const idea=posts.find(post=>post.title===title)
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:url})
  const readClipboard=async()=>(await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n')
  await dialog.getByText('Подписи вложений Telegram · 3',{exact:true}).click()
  await dialog.getByRole('button',{name:'Скопировать подпись 2',exact:true}).click()
  assert.equal(await readClipboard(),'Вторая иллюстрация')
  const files=idea.channelFiles.telegram
  assert.deepEqual(files.map(f=>f.name),['two.txt','one.txt'])
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
  try {
    await scanPass(pool,fileRoot,async path=>{
      const bytes=await readFile(path)
      return [Buffer.from('one'),Buffer.from('two')].some(expected=>expected.equals(bytes))?'clean':'rejected'
    })
  } finally {await closePool()}
  const download=async(platform)=>{
    const event=page.waitForEvent('download')
    await dialog.getByRole('button',{name:'Скачать комплект для '+platform,exact:true}).click()
    const zip=await event
    return unzipSync(await readFile(await zip.path()))
  }
  const rightsPath=url+'/api/assets/'+files[0].id+'/rights'
  const attribution={revision:0,author:'Сотрудник учреждения',source:'Редакционный архив',sourceDate:'2026-12-01',
    terms:'С указанием автора',verified:true}
  assert.equal((await page.request.put(rightsPath,{headers:{'x-editor-request':'1'},data:attribution})).status(),200)
  const telegram=await download('Telegram')
  assert.deepEqual(Object.keys(telegram),['post.txt','01-photo.png','02-two.txt','03-one.txt','captions.txt','rights.txt'])
  assert.match(strFromU8(telegram['rights.txt']),/02-two\.txt[\s\S]*Сотрудник учреждения[\s\S]*С указанием автора/)
  assert.deepEqual(Buffer.from(telegram['01-photo.png']),original)
  assert.equal(strFromU8(telegram['02-two.txt']),'two')
  assert.equal(strFromU8(telegram['captions.txt']),'02-two.txt\nВторая иллюстрация')
  await dialog.getByRole('button',{name:'VK',exact:true}).click()
  assert.equal(await preview.locator('img').count(),1)
  assert.equal(await preview.getByRole('link').filter({hasText:'Скачать вложение'}).count(),0)
  const vk=await download('VK')
  assert.deepEqual(Object.keys(vk),['post.txt','01-photo.png'])
  assert.equal(strFromU8(vk['post.txt']),idea.versions.vk)
  const headers={'x-editor-request':'1'}
  const endpoint=url+'/api/posts/'+idea.id
  const submitted=await page.request.put(endpoint,{headers,data:{...idea,status:'review'}})
  assert.equal(submitted.status(),200)
  const {revision}=await submitted.json()
  assert.equal((await page.request.post(endpoint+'/workflow',{headers,data:{kind:'approve',revision}})).status(),200)
  const snapshot=await (await page.request.get(endpoint+'/approvals/'+revision)).json()
  assert.deepEqual(snapshot.channelFiles.telegram,files)
  assert.equal(snapshot.approvedFiles[files[0].id].sha256,createHash('sha256').update('two').digest('hex'))
  assert.equal(snapshot.approvedFiles[files[0].id].rights.author,attribution.author)
  assert.equal((await page.request.put(rightsPath,{headers,data:{...attribution,revision:1,author:'Исправленное имя'}})).status(),200)
  const originalApproval=await (await page.request.get(endpoint+'/approvals/'+revision)).json()
  assert.equal(originalApproval.approvedFiles[files[0].id].rights.author,attribution.author)
  await open()
  await editorStep(page,'Публикация')
  await dialog.getByText('История согласования и размещений',{exact:true}).click()
  await dialog.getByRole('button',{name:'Открыть согласованный текст'}).click()
  const archiveEvent=page.waitForEvent('download')
  await dialog.getByRole('button',{name:'Скачать согласованный комплект для Telegram'}).click()
  const archive=unzipSync(await readFile(await (await archiveEvent).path()))
  assert.ok(strFromU8(archive['rights.txt']).includes(attribution.author))
  assert.ok(strFromU8(archive['rights-current.txt']).includes('Исправленное имя'))
  assert.deepEqual(archive['02-two.txt'],telegram['02-two.txt'])
  await dialog.getByRole('button',{name:'Закрыть редактор'}).click()
  const result=await page.request.put(url+'/api/posts/'+crypto.randomUUID(),{
    headers:{'x-editor-request':'1'},data:{organization:'parks',platforms:['telegram'],status:'draft',title:'Чужое вложение',body:'',date:'',channelFiles:{telegram:files}}
  })
  assert.equal(result.status(),422)
  const photoTitle='Фотография только для Telegram'
  const photoPost={organization:idea.organization,title:photoTitle,body:'Общий текст',status:'draft',date:'',
    platforms:['telegram','vk'],channelFiles:{telegram:[{id:idea.imageAssetId,name:'photo.png',caption:'Фото из архива'}]}}
  assert.equal((await page.request.put(url+'/api/posts/'+crypto.randomUUID(),{headers,data:photoPost})).status(),200)
  await page.goto(url+'/#calendar/bank')
  await page.reload()
  await page.getByRole('button',{name:'Открыть пост «'+photoTitle+'»',exact:true}).click()
  await editorStep(page,'Публикация')
  await dialog.getByRole('button',{name:'Telegram',exact:true}).click()
  const photo=preview.getByRole('img',{name:'Фото из архива'})
  await photo.waitFor()
  await photo.evaluate(img=>img.decode())
  assert.ok(await photo.evaluate(img=>img.naturalWidth>0))
  for(const label of ['Скопировать текст для Telegram','Скопировать с оформлением для Telegram']){
    await dialog.getByRole('button',{name:label,exact:true}).click()
    assert.equal(await readClipboard(),[photoTitle,photoPost.body,'Фото из архива'].join('\n\n'))
  }
  await dialog.getByRole('button',{name:'VK',exact:true}).click()
  assert.equal(await preview.getByRole('img').count(),0)
  await dialog.getByRole('button',{name:'Закрыть редактор'}).click()
  await dialog.waitFor({state:'hidden'})
}
