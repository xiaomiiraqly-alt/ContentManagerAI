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

test('Редактор выбирает поисковый результат, проверяет снимок и прикрепляет только выбранную выдержку',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'search-source-ui-')),password=randomUUID()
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

  const page=await login('editor')
  const job=randomUUID(),snapshot=randomUUID(),phrase='лесные птицы'
  const source={url:'https://example.org/birds',title:'Птицы заказника',excerpt:'Открытая выдержка',date:null}
  const result={provider:'Тестовый поиск',results:[source]}
  const contents={id:snapshot,url:source.url,title:source.title,text:'Сегодня орнитологи наблюдали птиц.',fetchedAt:new Date().toISOString(),hash:'test',previousHash:'earlier',changed:true}
  let latestPage=contents
  const searches=[],reads=[]
  let finished=false
  // Simulate search and network retrieval. Saving a card and reopening the snapshot use the real API.
  const hash=createHash('sha256').update(contents.text).digest('hex')
  await pool.query("INSERT INTO source_page_contents(org_id,hash,raw,text_hash,media_type,title,body) VALUES('parks',$1,$2,$1,'text/plain',$3,$4)",
    [hash,Buffer.from(contents.text),contents.title,contents.text])
  await pool.query("INSERT INTO source_page_snapshots(id,org_id,url,hash,fetched_by) SELECT $1,'parks',$2,$3,id FROM users WHERE login='editor'",[snapshot,source.url,hash])
  await page.route('**/api/organizations/parks/source-search',async route=>{
    searches.push(route.request().postDataJSON())
    await route.fulfill(searches.length===1?{json:result}:{status:202,json:{deferred:true,id:job}})
  })
  await page.route('**/api/organizations/parks/source-pages',async route=>{
    reads.push(route.request().postDataJSON())
    await route.fulfill({json:latestPage})
  })
  await page.route('**/api/organizations/parks/deferred-ai?action=search',route=>route.fulfill({
    json:searches.length<2?[]:[{id:job,title:phrase,action:'search',state:finished?'done':'waiting',created_at:contents.fetchedAt}],
  }))
  await page.route('**/api/organizations/parks/deferred-ai/'+job,route=>route.fulfill({json:{state:'done',result}}))
  await page.goto(url)
  await page.getByRole('button',{name:'Новый пост',exact:true}).click()
  const dialog=page.locator('.post-editor')
  await dialog.getByLabel('Заголовок',{exact:true}).fill('Внутренний черновик')
  await dialog.getByLabel('Текст поста',{exact:true}).fill('Служебное примечание')
  await editorTools(page)
  await dialog.getByText('Допуск к обработке и публикации',{exact:true}).click()
  await dialog.getByLabel('Допустимая обработка').selectOption('public')
  await editorStep(page,'Материалы')
  const sources=dialog.locator('summary').filter({hasText:/^Источники и расхождения/}).locator('..')
  await expect(sources).toHaveCount(1)
  await sources.locator(':scope > summary').click()
  const search=sources.locator('details').filter({has:page.locator('summary').filter({hasText:'Поиск общедоступных источников'})})
  await sources.getByText('Поиск общедоступных источников',{exact:true}).click()
  const query=search.getByLabel('Поисковая фраза'),consent=search.getByLabel(/Эта фраза общедоступна/),submit=search.getByRole('button',{name:'Найти источники'})
  await expect(query).toHaveValue('')
  await query.fill(phrase);await expect(submit).toBeDisabled()
  await consent.check();await submit.click()
  await expect(search.getByRole('link',{name:source.title})).toBeVisible()
  await expect(consent).not.toBeChecked()
  const materialId=(await pool.query("SELECT id FROM materials WHERE title='Внутренний черновик'")).rows[0].id
  assert.deepEqual(searches,[{query:phrase,materialId,allowExternal:true}])
  await search.getByRole('button',{name:'Перенести в поля источника'}).click()
  const sourceUrl=sources.getByLabel('Ссылка на источник'),sourceDate=sources.getByLabel('Дата источника'),excerpt=sources.getByLabel('Выдержка из источника')
  await expect(sourceUrl).toHaveValue(source.url);await expect(sourceDate).toHaveValue('');await expect(excerpt).toHaveValue(source.excerpt)
  await expect(sources.locator(':scope > summary')).toContainText('· 0')
  await sourceUrl.fill('');await excerpt.fill('')
  const site=search.getByLabel(/Домен источника/)
  await consent.check();await site.fill('https://example.org')
  await expect(consent).not.toBeChecked();await expect(submit).toBeDisabled()
  await expect(search.getByRole('link',{name:source.title})).toHaveCount(0)
  await site.fill('Example.ORG');await query.fill('а'.repeat(500))
  await expect(consent).toBeDisabled()
  await expect(search.getByRole('alert')).toContainText('500')
  await query.fill(phrase)
  await expect(search.getByText(phrase+' site:example.org',{exact:true})).toBeVisible()
  await consent.check();await submit.click()
  const history=search.locator('details').filter({has:page.locator('summary').filter({hasText:'Мои отложенные поиски'})})
  await expect(history.getByText(/Поиск источников · Ожидает/)).toBeVisible()
  assert.deepEqual(searches[1],{query:phrase,site:'example.org',allowExternal:true,materialId})
  await history.locator('summary').click();finished=true;await history.locator('summary').click()
  await history.getByRole('button',{name:'Открыть ответ'}).click()
  await history.getByRole('button',{name:'Прочитать первоисточник'}).click()
  await expect(history.getByText(/Текст изменился с прошлого чтения/)).toBeVisible()
  assert.deepEqual(reads,[{url:source.url,allowExternal:true}])
  const text=history.getByLabel('Текст страницы')
  const expected=contents.text.split(' ')[0]
  await text.focus()
  await text.evaluate((field,length)=>field.setSelectionRange(0,length,'forward'),expected.length-1)
  await text.press('Shift+ArrowRight')
  assert.equal(await text.evaluate(field=>field.value.slice(field.selectionStart,field.selectionEnd).trim()),expected)
  await history.getByRole('button',{name:'Перенести выделенную выдержку'}).click()
  await expect(excerpt).toHaveValue(expected);await expect(sourceDate).toHaveValue('')
  await sourceDate.fill('2026-03-15')
  const saved=page.waitForResponse(response=>response.request().method()==='PUT' && response.url().includes('/api/posts/') &&
    response.request().postDataJSON().sources?.[0]?.snapshotId===snapshot)
  await sources.getByRole('button',{name:'Прикрепить источник'}).click()
  assert.equal((await saved).status(),200)
  await expect(sources.locator(':scope > summary')).toContainText('· 1')
  const opened=page.waitForResponse(response=>response.url().endsWith('/source-pages/'+snapshot))
  await sources.getByRole('button',{name:'Открыть сохранённую страницу'}).click()
  assert.equal((await opened).status(),200)
  await expect(sources.getByRole('region',{name:'Текст первоисточника'}).first().getByLabel('Текст страницы')).toHaveValue(contents.text)
  const attached=sources.getByRole('region',{name:'Текст первоисточника'}).first()
  await expect(attached.getByRole('link',{name:'Скачать исходный файл'})).toHaveAttribute('href','/api/organizations/parks/source-pages/'+snapshot+'/original')
  const check=attached.getByRole('button',{name:'Проверить актуальность цитаты'})
  latestPage={...contents,hash:'changed-page',previousHash:'changed-page',changed:false,text:'Завтра будут наблюдать птиц.'}
  await check.click()
  await expect(attached.getByText('Текст изменился относительно прикреплённого снимка.')).toBeVisible()
  await expect(attached.getByText('Точная цитата отсутствует в новой версии.')).toBeVisible()
  await expect(attached.getByLabel('Текст страницы')).toHaveValue(contents.text)
  latestPage={...contents,hash:'changed-again',changed:true,text:expected+' в заказнике нашли следы.'}
  await check.click()
  await expect(attached.getByText('Точная цитата найдена в новой версии.')).toBeVisible()
  latestPage={...contents,hash,previousHash:'changed-again',changed:true}
  await check.click()
  await expect(attached.getByText('Текст совпадает с прикреплённым снимком.')).toBeVisible()
  await expect(sources.getByText(expected,{exact:true})).toBeVisible()
  assert.equal(reads.length,4)
  assert.ok(reads.every(body=>body.url===source.url && body.allowExternal===true))
  await editorStep(page,'Текст')
  await expect(dialog.getByLabel('Текст поста',{exact:true})).toHaveValue('Служебное примечание')
})
