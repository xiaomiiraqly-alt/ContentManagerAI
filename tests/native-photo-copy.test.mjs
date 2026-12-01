import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'

test('браузер формирует копии из пикселей оригинала и отклоняет недоступный или слишком большой файл до декодирования',async t=>{
  const component=resolve('src/NativePhotoCopy.jsx').replaceAll('\\','/')
  const entry=resolve('src/native-photo-copy-fixture.js').replaceAll('\\','/')
  const result=await build({configFile:false,logLevel:'silent',plugins:[{
    name:'photo-copy-test',
    resolveId(id){if(id.replaceAll('\\','/')===entry)return entry},
    load(id){if(id===entry)return [
      "import React from 'react'","import {createRoot} from 'react-dom/client'",
      "import {NativePhotoCopy} from "+JSON.stringify(component),
      "const root=createRoot(document.getElementById('root'));window.show=(sourceId,settings)=>root.render(React.createElement(NativePhotoCopy,{sourceId,settings}))"
    ].join('\n')}
  }],define:{'process.env.NODE_ENV':JSON.stringify('production')},build:{write:false,lib:{entry,name:'PhotoTest',formats:['iife']}}})
  const js=(Array.isArray(result)?result[0]:result).output.find(item=>item.type==='chunk').code
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const origin='http://photo-fixture.test',assets=new Map(),requests=[],blocked=[]
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){blocked.push(url.origin);return route.abort()}
    if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<meta charset=utf-8><div id="root"></div><script src="/test.js"></script>'})
    if(url.pathname==='/test.js')return route.fulfill({contentType:'text/javascript; charset=utf-8',body:js})
    requests.push([route.request().method(),url.pathname])
    const file=assets.get(url.pathname)
    return file?route.fulfill({body:file,contentType:'application/octet-stream'}):route.fulfill({status:403})
  })
  await page.goto(origin)
  const files=await page.evaluate(()=>{
    window.decoded=0;window.revoked=[]
    const decode=window.createImageBitmap.bind(window),revoke=URL.revokeObjectURL.bind(URL)
    window.createImageBitmap=(...args)=>{window.decoded++;return decode(...args)}
    URL.revokeObjectURL=url=>{window.revoked.push(url);revoke(url)}
    const canvas=document.createElement('canvas');canvas.width=6;canvas.height=2
    const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,3,2);ctx.fillStyle='blue';ctx.fillRect(3,0,3,2)
    return ['png','jpeg','webp'].map(format=>canvas.toDataURL('image/'+format).split(',')[1])
  })
  for(const [index,fmt] of ['png','jpeg','webp'].entries())assets.set('/api/assets/'+fmt+'/download',Buffer.from(files[index],'base64'))
  const oversized=Buffer.from(files[0],'base64');oversized.writeUInt32BE(25_000_000,16)
  assets.set('/api/assets/oversized/download',oversized)
  const button=page.getByRole('button',{name:'Подготовить копию в браузере'}),preview=page.getByAltText('Предпросмотр подготовленной копии')
  async function show(id,settings){
    await page.evaluate(([id,s])=>window.show(id,s),[id,{width:2,height:2,fit:'cover',format:'png',quality:90,...settings}])
    await expect(preview).toHaveCount(0)
    await button.click().catch(async error=>{throw new Error([error.message,...errors,await page.locator("body").innerText()].join("\n"))})
  }
  async function pixel(x,y){
    return preview.evaluate(async(image,[x,y])=>{
      await image.decode()
      const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0)
      return [...ctx.getImageData(x,y,1,1).data]
    },[x,y])
  }
  await show('png',{position:'west'})
  assert.deepEqual(await pixel(0,0),[255,0,0,255])
  const firstUrl=await preview.getAttribute('src')
  await show('png',{position:'east'})
  assert.deepEqual(await pixel(0,0),[0,0,255,255])
  assert.ok(await page.evaluate(url=>window.revoked.includes(url),firstUrl))
  await show('png',{fit:'contain',width:6,height:6})
  assert.deepEqual(await pixel(0,0),[255,255,255,255])
  assert.deepEqual(await pixel(5,2),[0,0,255,255])
  await expect(page.getByRole('link',{name:'Скачать копию'})).toHaveAttribute('download','photo-6x6.png')
  for(const format of ['jpeg','webp']){
    await show(format,{format})
    await expect(preview).toBeVisible()
    const mime=await preview.evaluate(async img=>(await (await fetch(img.src)).blob()).type)
    assert.equal(mime,'image/'+format)
  }
  const decodes=await page.evaluate(()=>window.decoded)
  await show('forbidden',{})
  await expect(page.getByRole('alert')).toContainText('Оригинал недоступен')
  await show('oversized',{})
  await expect(page.getByRole('alert')).toContainText('40 мегапикселей')
  assert.equal(await page.evaluate(()=>window.decoded),decodes)
  assert.deepEqual(requests,['png','png','png','jpeg','webp','forbidden','oversized'].map(id=>['GET','/api/assets/'+id+'/download']))
  assert.deepEqual(blocked,[])
})
