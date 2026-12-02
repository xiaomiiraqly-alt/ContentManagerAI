import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {launchTestBrowser} from './test-browser.mjs'

async function localPort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('календарь открывает обзор, карточку просроченной задачи и общий поиск через меню и клавиатуру',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'operations-entry-'))
  const port=await localPort(),password=randomUUID()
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
  assert.ok((await pool.query('SELECT 1 FROM schema_versions WHERE version=62')).rowCount)
  const actor=randomUUID(),token=randomUUID(),taskId=randomUUID(),other=randomUUID(),bank=randomUUID()
  const common='Полевой маршрут',ownTitle=common+' инспектора',otherTitle=common+' закрытого учреждения'
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'entry-test','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[actor])
  await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),actor])
  async function material(id,org,title,status){
    const body='Содержимое '+title,content={title,body,status,platforms:['vk'],organization:org,time:'',placed:[],tag:'Новости'}
    await pool.query('INSERT INTO materials(id,org_id,title,body,content) VALUES($1,$2,$3,$4,$5)',[id,org,title,body,content])
  }
  await material(taskId,'parks',ownTitle,'review')
  await material(other,'ministry',otherTitle,'review')
  await material(bank,'parks','Идея из банка','draft')
  const documentId=randomUUID(),hiddenDocument=randomUUID()
  for(const [id,org,name] of [[documentId,'parks',common+' — справка.pdf'],[hiddenDocument,'ministry',common+' — закрытая справка.pdf']]){
    await pool.query("INSERT INTO assets(id,org_id,name,bytes,state) VALUES($1,$2,$3,10,'clean')",[id,org,name])
  }
  await pool.query("INSERT INTO revision_tasks(material_id,assignee,due_on,reason,returned_revision) VALUES($1,$2,(now() AT TIME ZONE 'Europe/Moscow')::date-1,'Уточнить маршрут',1)",[taskId,actor])
  const browser=await launchTestBrowser()
  try{
    const context=await browser.newContext()
    await context.addCookies([{name:'session',value:token,url,httpOnly:true,sameSite:'Lax'}])
    const page=await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(url)
    await page.getByRole('heading',{name:'Контент-план',exact:true}).waitFor()
    await page.getByRole('navigation',{name:'Разделы'}).getByRole('link',{name:'Обзор',exact:true}).click()
    await page.getByRole('heading',{name:'Рабочий обзор'}).waitFor()
    await page.getByRole('button',{name:/Просрочено/}).click()
    const overdue=page.getByRole('region',{name:'Просроченные задачи'})
    const opened=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/posts/'+taskId)
    await overdue.getByRole('button',{name:ownTitle}).click()
    assert.equal((await opened).status(),200)
    const editor=page.getByRole('dialog').filter({has:page.getByLabel('Заголовок',{exact:true})})
    assert.equal(await editor.getByLabel('Заголовок',{exact:true}).inputValue(),ownTitle)
    await editor.getByRole('button',{name:'Закрыть редактор',exact:true}).click()
    await editor.waitFor({state:'hidden'})
    await page.keyboard.press('Control+k')
    await page.getByRole('heading',{name:'Общий поиск',exact:true}).waitFor()
    const input=page.getByRole('searchbox',{name:'Поисковый запрос'})
    assert.ok(await input.evaluate(el=>document.activeElement===el))
    await input.fill(common)
    const query=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/search' && new URL(r.url()).searchParams.get('q')===common)
    await page.getByRole('button',{name:'Найти',exact:true}).click()
    const response=await query
    assert.equal(response.status(),200)
    const rows=(await response.json()).rows
    assert.ok(rows.some(r=>r.materialId===taskId))
    assert.ok(rows.some(r=>r.assetId===documentId))
    assert.ok(rows.every(r=>r.org==='parks' && r.materialId!==other && r.assetId!==hiddenDocument))
    const results=page.getByRole('region',{name:'Результаты по запросу «'+common+'»'})
    await results.getByRole('button',{name:ownTitle}).waitFor()
    assert.equal(await results.getByText(otherTitle,{exact:true}).count(),0)
    assert.equal(await results.getByRole('link',{name:/справка.pdf/}).getAttribute('href'),'/api/assets/'+documentId+'/download')
    async function menu(label){
      await page.getByRole('button',{name:'Открыть меню разделов'}).click()
      await page.getByRole('dialog',{name:'Меню разделов'}).getByRole('link',{name:label,exact:true}).click()
    }
    await menu('Банк идей')
    const ideas=page.getByRole('complementary',{name:'Банк идей'})
    await ideas.getByRole('button',{name:'Открыть пост «Идея из банка»'}).waitFor()
    assert.equal(new URL(page.url()).hash,'#calendar/bank')
    await menu('Обзор')
    await page.getByRole('button',{name:/На согласовании/}).click()
    const review=page.getByRole('region',{name:'Материалы на согласовании'})
    await review.getByRole('button',{name:ownTitle}).waitFor()
    await review.getByText('На согласовании · версия 1',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).hash,'#overview')
  }finally{await browser.close()}
})
