import {createServer} from 'vite'
import {launchTestBrowser} from './test-browser.mjs'
import {unzipSync} from 'fflate'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'

const server=await createServer({server:{host:'127.0.0.1',port:0}})
let browser
try {
  await server.listen()
  browser=await launchTestBrowser()
  const page=await browser.newPage()
  await page.route('**/cover-test',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
  await page.goto(new URL('/cover-test',server.resolvedUrls.local[0]).href)
  const red=await page.evaluate(async()=>{
    const React=(await import('/node_modules/.vite/deps/react.js')).default
    const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default
    const {default:Cover}=await import('/src/CoverExport.jsx')
    function tile(color) {
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=64
      const ctx=canvas.getContext('2d')
      ctx.fillStyle=color
      ctx.fillRect(0,0,64,64)
      return canvas.toDataURL()
    }
    createRoot(document.querySelector('main')).render(React.createElement(Cover,{image:tile('blue'),title:'Cover'}))
    return tile('red').split(',')[1]
  })
  await page.locator('summary').click()
  const file={name:'red.png',mimeType:'image/png',buffer:Buffer.from(red,'base64')}
  await page.getByLabel('Логотип организации').setInputFiles(file)
  await page.getByLabel('Положение логотипа').selectOption('left')
  async function waitForRed(x,y) {
    await page.waitForFunction(([x,y])=>document.querySelector('canvas').getContext('2d').getImageData(x,y,1,1).data[0]===255,[x,y])
  }
  await waitForRed(60,60)
  const add=page.getByText('Добавить текущий кадр в карусель')
  await add.click()
  await page.getByLabel('Изображение для кадра').setInputFiles(file)
  await waitForRed(500,500)
  await add.click()
  await page.getByLabel('Переместить выше карточку 2').click()
  const downloading=page.waitForEvent('download')
  await page.getByText('Скачать карусель ZIP (2)').click()
  const entries=unzipSync(await fs.readFile(await (await downloading).path()))
  assert.deepEqual(Object.keys(entries),['001.png','002.png'])
  for(const [name,bytes] of Object.entries(entries)) {
    const actual=await page.evaluate(async base64=>{
      const image=new Image()
      image.src='data:image/png;base64,'+base64
      await image.decode()
      const canvas=document.createElement('canvas')
      const ctx=canvas.getContext('2d')
      ctx.drawImage(image,0,0)
      return [image.width,image.height,...ctx.getImageData(0,0,1,1).data,...ctx.getImageData(60,60,1,1).data]
    },Buffer.from(bytes).toString('base64'))
    assert.deepEqual(actual,[1080,1080,...(name==='001.png'?[255,0,0,255]:[0,0,255,255]),255,0,0,255])
  }
  console.log('Chromium '+browser.version()+' OK: carousel order, dimensions, logo and pixels')
} finally {
  await browser?.close()
  await server.close()
}
