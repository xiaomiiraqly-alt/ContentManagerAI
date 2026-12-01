import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import sharp from 'sharp'
import {unzipSync} from 'fflate'
import {publishBytes} from '../server/publication-copy.mjs'
const digest=b=>createHash('sha256').update(b).digest('hex')
test('ручной ZIP содержит очищенную фотографию; крупное видео выдаётся по ссылке',async t=>{
  const vite=await createServer({server:{host:'127.0.0.1',port:0}});await vite.listen()
  t.after(()=>vite.close())
  const browser=await chromium.launch(existsSync(chromium.executablePath()) || !existsSync('/usr/bin/chromium')?{}:{executablePath:'/usr/bin/chromium'});t.after(()=>browser.close())
  const page=await browser.newPage(),id=randomUUID(),movie=randomUUID()
  const original=await sharp({create:{width:20,height:30,channels:3,background:'blue'}}).withExif({IFD0:{Artist:'Private'}}).jpeg().toBuffer()
  const safe=await publishBytes(original,'photo.jpg');assert.notEqual(digest(original),digest(safe.bytes))
  const cleanPng=await sharp(original).png().toBuffer();assert.deepEqual((await publishBytes(cleanPng,'photo.png')).bytes,cleanPng)
  let originalDownloads=0,movieDownloads=0
  await page.route('**/media-zip',r=>r.fulfill({body:'<main></main>',contentType:'text/html'}))
  await page.route('**/api/assets/**',async route=>{
    const url=new URL(route.request().url()),video=url.pathname.includes(movie)
    const source=video?'a'.repeat(64):digest(original),output=video?source:digest(safe.bytes),bytes=video?35000000:safe.bytes.length,name=video?'clip.mp4':'photo.jpg'
    if(url.pathname.endsWith('/rights'))return route.fulfill({json:{revision:0}})
    if(url.pathname.endsWith('/publication-copy')){
      assert.equal(url.searchParams.get('sha256'),source)
      if(url.searchParams.has('info'))return route.fulfill({json:{name,bytes,sha256:output,sourceSha256:source}})
      assert.equal(url.searchParams.get('copy'),output)
      if(video)movieDownloads++
      return route.fulfill({body:safe.bytes})
    }
    if(url.pathname.endsWith('/download')){originalDownloads++;return route.abort()}
    return route.fulfill({json:{state:'clean',id:video?movie:id,name,bytes,sha256:source}})
  })
  await page.goto(new URL('/media-zip',vite.resolvedUrls.local[0]).href)
  async function pack(fileId,name){
    const waiting=page.waitForEvent('download')
    await page.evaluate(async({fileId,name})=>{
      const {makePackage}=await import('/src/ChannelFiles.jsx')
      await makePackage({title:'Парк',body:'Наблюдения',platforms:['telegram'],versions:{},channelFiles:{telegram:[{id:fileId,name,caption:''}]}},'telegram')
    },{fileId,name})
    return unzipSync(await readFile(await (await waiting).path()))
  }
  const zip=await pack(id,'photo.jpg');assert.deepEqual(Buffer.from(zip['01-photo.jpg']),safe.bytes)
  assert.equal((await sharp(zip['01-photo.jpg']).metadata()).exif,undefined)
  const manifest=await pack(movie,'clip.mp4'),[file]=JSON.parse(new TextDecoder().decode(manifest['originals.json'])).files
  assert.ok(file.download.includes('/publication-copy?'));assert.equal(file.sha256,'a'.repeat(64))
  assert.equal(originalDownloads,0);assert.equal(movieDownloads,0)
})
