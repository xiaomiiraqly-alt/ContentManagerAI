import {editorStep} from './editor-sections.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {unzipSync,strFromU8} from 'fflate'
import {testDatabasePool} from './test-database-pool.mjs'
import {scanPass} from '../server/scan-quarantine.mjs'
import {fileDigest} from '../server/file-digest.mjs'
import {mkdtemp, open, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export async function verifyMobileUploads(page,url,png,{databaseUrl,fileRoot,videoMiB=21}) {
  await page.setViewportSize({width:390,height:844})
  await page.goto(url)
  const intake=page.getByRole('region',{name:'Быстро добавить тему',exact:true})
  const start=async title=>{
    await page.goto(url+'/#calendar/intake')
    const channels=intake.getByLabel('Учреждение и площадка')
    const telegram=channels.locator('option').filter({hasText:'Telegram'}).first()
    await channels.selectOption(await telegram.getAttribute('value'))
    await intake.getByLabel('Тема сообщения').fill(title)
    await intake.getByLabel('Что известно').fill('Материалы выезда')
  }
  const submit=intake.getByRole('button',{name:'В банк идей'})
  const saved=intake.getByText('Тема сохранена в банке идей.',{exact:true})
  const title='Проверка мобильной группы'
  await start(title)
  const photos=['первая','вторая','третья'].map(name=>({name:name+'.png',mimeType:'image/png',buffer:png}))
  await intake.locator('input[type=file]').setInputFiles(photos)
  let originalRequests=0
  page.on('request',req=>{if(req.url()===url+'/api/assets' && req.method()==='POST')originalRequests++})
  await page.route('**/api/posts/*',async route=>{
    const response=await route.fetch()
    assert.equal(response.status(),200)
    await route.abort('failed')
  },{times:1})
  await submit.click()
  await intake.locator('[role=status]').filter({hasText:/fetch|network/i}).waitFor()
  await page.reload()
  await intake.waitFor()
  assert.equal(await intake.getByLabel('Тема сообщения').inputValue(),title)
  assert.equal(await intake.getByLabel('Что известно').inputValue(),'Материалы выезда')
  await intake.getByText(/Загруженные вложения/).waitFor()
  await submit.click()
  await saved.waitFor()
  assert.equal(originalRequests,3)
  await page.reload()
  await page.getByRole('link',{name:'Открыть банк идей'}).click()
  const card=page.getByRole('button',{name:'Открыть пост «'+title+'»',exact:true})
  await card.getByText(/Уточнить: дату события/).waitFor()
  await card.click()
  const dialog=page.locator('.post-editor')
  await editorStep(page,'Материалы')
  for(const [i,photo] of photos.entries()){
    const item=dialog.getByRole('region',{name:'Вложение входящей темы '+(i+1),exact:true})
    await item.getByText(photo.name+' · Оригинал в карантине',{exact:true}).waitFor()
    await item.getByLabel('Обработка вложения').waitFor()
  }
  const materials=(await (await page.request.get(url+'/api/posts')).json()).filter(post=>post.title===title)
  assert.equal(materials.length,1)
  assert.equal(materials[0].revision,1)
  assert.equal(new Set(materials[0].intakeAssetIds).size,3)
  await dialog.getByRole('button',{name:'Закрыть редактор'}).click()

  const dir=await mkdtemp(join(tmpdir(),'cm-mobile-video-'))
  try{
    const video=join(dir,'пример.mp4')
    const handle=await open(video,'wx')
    try{
      await handle.truncate(videoMiB*1024*1024)
      await handle.write(Buffer.from('end'),0,3,videoMiB*1024*1024-3)
    }finally{await handle.close()}
    const videoTitle='Проверка возобновления на телефоне'
    await start(videoTitle)
    await intake.locator('input[type=file]').setInputFiles(video)
    const chunkRoute='**/api/asset-uploads/*/chunks?offset=*'
    let confirmed
    await page.route(chunkRoute,async route=>{
      const response=await route.fetch()
      assert.equal(response.status(),200)
      confirmed=await response.json()
      await route.abort('failed')
    },{times:1})
    await submit.click()
    await intake.getByText(/Загрузка прервана/).waitFor({timeout:180000})
    assert.equal(confirmed.offset,4*1024*1024)
    await page.reload()
    await intake.waitFor()
    assert.equal(await intake.getByLabel('Тема сообщения').inputValue(),videoTitle)
    await intake.getByText(/Выберите эти файлы повторно/).waitFor()
    await intake.locator('input[type=file]').setInputFiles(video)
    const resumed=page.waitForRequest(req=>req.url().includes('/chunks?offset='),{timeout:180000})
    await submit.click()
    const firstChunk=await resumed
    assert.equal(firstChunk.url(),url+'/api/asset-uploads/'+confirmed.id+'/chunks?offset='+confirmed.offset)
    await saved.waitFor({timeout:180000})
    const posts=await (await page.request.get(url+'/api/posts')).json()
    assert.deepEqual(posts.find(post=>post.title===videoTitle)?.intakeAssetIds,[confirmed.id])
    const asset=await (await page.request.get(url+'/api/assets/'+confirmed.id)).json()
    assert.equal(asset.bytes,videoMiB*1024*1024)
    assert.equal(asset.state,'quarantine')
    const {pool,closePool}=testDatabasePool({connectionString:databaseUrl})
    try{
      const videoHash=await fileDigest(video)
      const photoHash=createHash('sha256').update(png).digest('hex')
      await scanPass(pool,fileRoot,async path=>[videoHash,photoHash].includes(await fileDigest(path))?'clean':'rejected')
    }finally{await closePool()}
    await page.getByRole('link',{name:'Открыть банк идей'}).click()
    await page.getByRole('button',{name:'Открыть пост «'+videoTitle+'»',exact:true}).click()
    await editorStep(page,'Материалы')
    await dialog.getByRole('button',{name:'Добавить во вложения · Telegram',exact:true}).click()
    const issue=dialog.getByRole('button',{name:'Скачать комплект для Telegram',exact:true})
    const downloadPath='/api/assets/'+confirmed.id+'/download'
    let clientFetches=0
    page.on('request',req=>{
      if(req.url().includes(downloadPath) && ['fetch','xhr'].includes(req.resourceType()))clientFetches++
    })
    const archive=page.waitForEvent('download')
    await issue.click()
    const textZip=unzipSync(await readFile(await (await archive).path()))
    assert.deepEqual(Object.keys(textZip),['post.txt','originals.json'])
    assert.match(strFromU8(textZip['post.txt']),/Материалы выезда/)
    const [entry]=JSON.parse(strFromU8(textZip['originals.json'])).files
    assert.deepEqual([entry.originalName,entry.bytes,entry.sha256],['пример.mp4',asset.bytes,asset.sha256])
    const link=dialog.getByRole('region',{name:'Файлы комплекта для Telegram'}).getByRole('link')
    assert.equal(await link.getAttribute('href'),entry.download)
    assert.equal((await page.request.get(url+downloadPath+'?sha256='+'0'.repeat(64))).status(),409)
    const download=page.waitForEvent('download')
    await link.click()
    const bytes=await (await download).path()
    const sha=createHash('sha256')
    for await(const part of createReadStream(bytes))sha.update(part)
    assert.equal(sha.digest('hex'),asset.sha256)
    assert.equal(clientFetches,0)
  }finally{await rm(dir,{recursive:true,force:true})}
}
