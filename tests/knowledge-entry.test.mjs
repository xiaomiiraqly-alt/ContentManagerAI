import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises'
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

test('база знаний через меню индексирует файлы, меняет редакцию и открывает защищённую часть',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-entry-'))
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
  assert.equal((await pool.query('SHOW server_version_num')).rows[0].server_version_num.slice(0,2),'19')
  const actor=randomUUID(),token=randomUUID(),files=join(dir,'files')
  await mkdir(files,{recursive:true})
  await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'knowledge-editor','fixture')",[actor])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor')",[actor])
  await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),actor])
  const first=randomUUID(),second=randomUUID()
  const previous='Очистные сооружения',updated='Заповедная тропа'
  for(const [id,body,name] of [[first,previous,'Проект.txt'],[second,updated+' <em>проверено</em>','Положение.txt']]){
    const bytes=Buffer.from('Сведения учреждения\f'+body,'utf8')
    await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks',$2,$3,'clean',$4)",
      [id,name,bytes.length,createHash('sha256').update(bytes).digest('hex')])
    await writeFile(join(files,id),bytes)
  }
  const browser=await launchTestBrowser()
  try{
    const context=await browser.newContext()
    await context.addCookies([{name:'session',value:token,url,httpOnly:true,sameSite:'Lax'}])
    const page=await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(url)
    await page.getByRole('link',{name:'Все разделы',exact:true}).click()
    await page.getByRole('main').getByRole('link',{name:'База знаний',exact:true}).click()
    await page.getByRole('heading',{name:'База знаний',exact:true}).waitFor()
    await page.getByText('Добавить документ или редакцию',{exact:true}).click()
    const title='Положение о маршруте'
    await page.getByLabel('Название документа').fill(title)
    await page.getByLabel('Проверенный файл').selectOption(first)
    await page.getByRole('button',{name:'Индексировать документ',exact:true}).click()
    await page.getByText('Документ проиндексирован.',{exact:true}).waitFor()
    async function search(q){
      await page.getByLabel('Поиск по страницам документов').fill(q)
      await page.getByRole('button',{name:'Найти в документах'}).click()
    }
    await search(previous)
    const pageLink=page.getByRole('link',{name:new RegExp(title+' · часть 2')})
    await pageLink.waitFor()
    const oldHref=await pageLink.getAttribute('href')
    assert.equal((await page.request.head(url+oldHref)).status(),200)
    const doc=oldHref.split('/knowledge-documents/')[1].split('/')[0]
    const endpoint=url+'/api/posts/'+randomUUID()
    const source={id:randomUUID(),date:'2026-12-01',url:oldHref,excerpt:previous,knowledgeRef:{documentId:doc,revision:1,page:2}}
    const post={organization:'parks',platforms:['telegram'],status:'draft',title:'Материал с выдержкой',body:'',date:'',sources:[source]}
    const save=data=>page.request.put(endpoint,{headers:{'x-editor-request':'1'},data})
    assert.equal((await save({...post,sources:[{...source,excerpt:'Выдуманная цитата'}]})).status(),422)
    const created=await save(post)
    assert.equal(created.status(),200,await created.text())
    const {revision}=await created.json()
    await page.getByRole('link',{name:'Добавить документ или редакцию'}).click()
    await page.getByRole('combobox').filter({has:page.locator('option[value='+JSON.stringify(doc)+']')}).selectOption(doc)
    await page.getByLabel('Проверенный файл').selectOption(second)
    await page.getByRole('button',{name:'Индексировать новую редакцию'}).click()
    await page.getByText('Документ проиндексирован.',{exact:true}).waitFor()
    await page.reload()
    await search(previous)
    await page.getByText('Совпадений не найдено.',{exact:true}).waitFor()
    assert.equal((await page.request.get(url+oldHref)).status(),404)
    assert.equal((await page.request.head(url+oldHref)).status(),404)
    const original=await page.request.get(url+oldHref+'/original')
    assert.equal(original.status(),200)
    assert.deepEqual(await original.body(),await readFile(join(files,first)))
    const changed={...post,revision,body:'Обновлённый текст материала'}
    assert.equal((await save({...changed,sources:[{...source,id:randomUUID()}]})).status(),422)
    assert.equal((await save(changed)).status(),200)
    await search(updated)
    await pageLink.waitFor()
    const href=await pageLink.getAttribute('href')
    assert.equal(href,'/api/organizations/parks/knowledge-documents/'+doc+'/revisions/2/pages/2')
    const opened=context.waitForEvent('page')
    await pageLink.click()
    const detail=await opened
    await detail.waitForLoadState()
    assert.equal(new URL(detail.url()).origin,url)
    await detail.getByText(updated+' <em>проверено</em>',{exact:true}).waitFor()
    assert.equal(await detail.locator('em').count(),0)
    assert.equal(await detail.getByRole('link',{name:'Скачать оригинал'}).getAttribute('href'),'/api/assets/'+second+'/download')
    const response=await page.request.get(detail.url())
    assert.match(response.headers()['content-security-policy'],/default-src 'none'/)
    assert.equal((await fetch(detail.url())).status,401)
  }finally{await browser.close()}
})
