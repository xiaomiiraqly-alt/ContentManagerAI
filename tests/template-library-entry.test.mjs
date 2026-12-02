import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {Pool} from 'pg'
import {chromium} from '@playwright/test'

async function localPort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('библиотека шаблонов соблюдает роли и сохраняет локальную правку при конфликте версий',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'template-library-'))
  const port=await localPort(),password=randomUUID()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:true,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const pool=new Pool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  const server=spawn(process.execPath,['server/app.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,
    DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',HOST:'127.0.0.1',PORT:String(httpPort),
    FILE_ROOT:join(dir,'files'),BOOTSTRAP_KEY:randomUUID(),COOKIE_SECURE:'false'}})
  let log=''
  server.stderr.on('data',chunk=>{log=(log+chunk.toString()).slice(-4000)})
  t.after(async()=>{
    if(server.exitCode===null && server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await pool.end();await pg.stop()
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200})
  })
  let ready=false
  for(let i=0;i<120 && !ready && server.exitCode===null;i++){
    try{ready=(await fetch(url+'/api/health')).ok}catch{}
    if(!ready)await delay(150)
  }
  assert.ok(ready,log.replaceAll(password,'***'))
  assert.ok((await pool.query('SELECT 1 FROM schema_versions WHERE version=62')).rowCount)
  const adminToken=randomUUID(),readerToken=randomUUID()
  for(const [role,token] of [['admin',adminToken],['editor',readerToken]]){
    const id=randomUUID()
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,'parks',$2)",[id,role])
    await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),id])
  }
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  try{
    async function open(token){
      const ctx=await browser.newContext()
      await ctx.addCookies([{name:'session',value:token,url,httpOnly:true,sameSite:'Lax'}])
      const page=await ctx.newPage()
      page.setDefaultTimeout(10000)
      await page.goto(url)
      await page.getByRole('button',{name:'Открыть меню разделов'}).click()
      await page.getByRole('dialog',{name:'Меню разделов'}).getByRole('link',{name:'Шаблоны',exact:true}).click()
      await page.getByRole('heading',{name:'Шаблоны публикаций'}).waitFor()
      await page.getByLabel('Площадка шаблона').selectOption('vk')
      return page
    }
    const admin=await open(adminToken),text=admin.getByLabel('Макет публикации')
    await admin.getByLabel('Рубрика шаблона').selectOption('Новости')
    await text.fill('Обзор: {текст} {тег}')
    await admin.getByLabel('Фиксированный тег').fill('#Новости')
    await admin.getByRole('button',{name:'Сохранить шаблон'}).click()
    await admin.getByText('Шаблон сохранён. Версия 1.').waitFor()
    await text.fill('Моя правка {текст} {тег}')
    const conflict=await admin.request.put(url+'/api/organizations/parks/template',{headers:{'x-editor-request':'1'},data:{platform:'vk',scope:'Новости',layout:'Другая правка {текст} {тег}',tag:'#Новости',revision:1}})
    assert.equal(conflict.status(),200)
    await admin.getByRole('button',{name:'Сохранить шаблон'}).click()
    await admin.getByRole('button',{name:'Продолжить с моим текстом'}).waitFor()
    assert.equal(await text.inputValue(),'Моя правка {текст} {тег}')
    await admin.getByText('Другая правка {текст} {тег}',{exact:true}).waitFor()
    await admin.getByRole('button',{name:'Продолжить с моим текстом'}).click()
    await admin.getByRole('button',{name:'Сохранить шаблон'}).click()
    await admin.getByText('Шаблон сохранён. Версия 3.').waitFor()
    const reader=await open(readerToken)
    await reader.getByLabel('Рубрика шаблона').selectOption('Новости')
    assert.equal(await reader.getByLabel('Макет публикации').inputValue(),'Моя правка {текст} {тег}')
    assert.equal(await reader.getByLabel('Макет публикации').isEditable(),false)
    assert.equal(await reader.getByRole('button',{name:'Сохранить шаблон'}).count(),0)
    assert.equal((await reader.request.put(url+'/api/organizations/parks/template',{headers:{'x-editor-request':'1'},data:{platform:'vk',scope:'Новости',layout:'{текст}',tag:'',revision:3}})).status(),403)
  }finally{await browser.close()}
})
