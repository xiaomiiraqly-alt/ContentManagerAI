import {editorStep,editorTools} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {launchTestBrowser} from './test-browser.mjs'
import {Client} from 'pg'
import {unzipSync,strFromU8} from 'fflate'

async function freePort(){
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('сквозной путь владельца: мобильное вложение и источник, календарь, ручные размещения и отчёт',async t=>{
  const root=await mkdtemp(join(tmpdir(),'owner-journey-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const password=randomUUID(),dbPort=await freePort()
  const pg=new EmbeddedPostgres({databaseDir:join(root,'db'),port:dbPort,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const port=await freePort(),url='http://127.0.0.1:'+port
  const server=spawn(process.execPath,['server/app.ts'],{stdio:['ignore','ignore','inherit'],env:{...process.env,
    DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+dbPort+'/postgres',BOOTSTRAP_KEY:password,
    FILE_ROOT:join(root,'files'),PORT:String(port),COOKIE_SECURE:'false'}})
  let browser
  try{
    for(let i=0;i<120;i++){
      if(server.exitCode!==null)throw new Error('API завершился до готовности')
      if(await fetch(url+'/api/health').then(r=>r.ok).catch(()=>false))break
      await delay(250)
    }
    browser=await launchTestBrowser()
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
    page.setDefaultTimeout(15000)
    const title='Полевой учёт птиц',excerpt='На маршруте замечены две цапли.'
    const body=excerpt+' Наблюдения занесены в журнал.'
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date())
    await page.goto(url)
    await page.getByLabel('Ключ установки').fill(password)
    await page.getByLabel('Логин').fill('owner')
    await page.getByLabel('Пароль',{exact:true}).fill(password)
    await page.getByRole('button',{name:'Создать владельца'}).click()
    await page.locator('.plan-links').getByRole('link',{name:'Быстро добавить тему',exact:true}).click()
    await page.getByLabel('Тема сообщения').fill(title)
    await page.getByLabel('Учреждение и площадка').selectOption('parks-telegram')
    await page.locator('input[name=attachment]').setInputFiles({name:'Наблюдения.txt',mimeType:'text/plain',buffer:Buffer.from(excerpt)})
    await page.getByLabel('Что известно').fill(excerpt)
    await page.getByLabel('Дата события').fill(day)
    await page.getByRole('button',{name:'В банк идей'}).click()
    await page.getByText('Тема сохранена в банке идей.',{exact:true}).waitFor()
    await page.getByRole('link',{name:'Открыть банк идей'}).click()
    const card=page.getByRole('button',{name:'Открыть пост «'+title+'»'})
    await card.focus()
    await page.keyboard.press('Enter')
    const dialog=page.locator('.post-editor'),button=name=>dialog.getByRole('button',{name,exact:true})
    await editorStep(page,'Материалы')
    await dialog.getByText('Наблюдения.txt · Оригинал в карантине',{exact:true}).waitFor()
    // Stand in for a successful scan in this isolated DB. The production worker is tested separately.
    const scanner=new Client({host:'127.0.0.1',port:dbPort,user:'postgres',password,database:'postgres'})
    await scanner.connect()
    try{
      assert.equal((await scanner.query("UPDATE assets SET state='clean' WHERE name='Наблюдения.txt' AND org_id='parks' AND state='quarantine'")).rowCount,1)
    }finally{await scanner.end()}
    await button('Добавить во вложения · Telegram').click()
    await button('Добавлено во вложения · Telegram').waitFor()
    await dialog.getByText('Источники и расхождения · 0',{exact:true}).click()
    const citation='https://example.org/field-notes'
    await dialog.getByLabel('Ссылка на источник').fill(citation)
    await dialog.getByLabel('Дата источника').fill(day)
    await dialog.getByLabel('Выдержка из источника').fill(excerpt)
    await button('Прикрепить источник').click()
    await dialog.getByText('Источники и расхождения · 1',{exact:true}).waitFor()
    await editorStep(page,'Текст')
    await dialog.getByLabel('Текст поста',{exact:true}).fill(body)
    await editorStep(page,'Планирование')
    await dialog.getByRole('group',{name:'Площадки',exact:true}).getByLabel('VK',{exact:true}).check()
    await editorTools(page)
    await button('Применить шаблоны').click()
    await button('Закрыть редактор').click()
    await dialog.waitFor({state:'hidden'})
    const posts=async()=>(await page.request.get(url+'/api/posts')).json()
    const [post]=await posts()
    assert.equal(post.sources[0].excerpt,excerpt)
    assert.equal(post.sources[0].url,citation)
    assert.equal(post.body,body)
    assert.deepEqual(Object.keys(post.versions).sort(),['telegram','vk'])
    assert.equal(post.intakeAssetIds.length,1)
    assert.equal(post.channelFiles.telegram[0].id,post.intakeAssetIds[0])
    await page.getByRole('link',{name:'К календарю',exact:true}).click()
    await page.locator('.plan-links').getByRole('link',{name:'Перенести публикацию',exact:true}).click()
    const move=page.getByRole('form',{name:'Перенос публикации'})
    await move.getByLabel('Материал').selectOption(post.id)
    await move.getByLabel('Новая дата').fill(day)
    await move.getByRole('button',{name:'Сохранить перенос'}).press('Enter')
    await move.waitFor({state:'hidden'})
    await page.reload()
    await page.setViewportSize({width:1280,height:840})
    await card.click()
    await editorStep(page,'Публикация')
    await button('Отметить готовым к размещению').click()
    const packageEvent=page.waitForEvent('download')
    await button('Скачать комплект для Telegram').click()
    const files=unzipSync(await readFile(await (await packageEvent).path()))
    assert.equal(strFromU8(files['01-Наблюдения.txt']),excerpt)
    assert.ok(strFromU8(files['post.txt']).includes(body))
    await button('Подтвердить ручное размещение · Telegram').click()
    await button('Размещение подтверждено · Telegram').waitFor()
    assert.deepEqual((await posts())[0].placed,['parks-telegram'])
    await button('Подтвердить ручное размещение · VK').click()
    await button('Размещение подтверждено · VK').waitFor()
    await button('Закрыть редактор').click()
    await page.reload()
    const [published]=await posts()
    assert.equal(published.id,post.id)
    assert.equal(published.status,'published')
    assert.equal(published.date,day)
    assert.deepEqual(published.intakeAssetIds,post.intakeAssetIds)
    assert.deepEqual(published.sources,post.sources)
    await page.getByRole('link',{name:'Аналитика',exact:true}).click()
    await page.getByRole('link',{name:'Отчёты и выгрузка'}).click()
    const rows=page.getByLabel('Таблица показателей размещений').getByRole('row').filter({hasText:title})
    await rows.nth(1).waitFor()
    assert.equal(await rows.count(),2)
    const download=page.waitForEvent('download')
    await page.getByRole('link',{name:'Скачать CSV',exact:true}).click()
    const csv=await readFile(await (await download).path(),'utf8')
    assert.equal(csv.split(/\r?\n/).filter(line=>line.includes(title)).length,2)
    const audit=await (await page.request.get(url+'/api/posts/'+post.id+'/history')).json()
    assert.deepEqual(audit.filter(row=>row.kind==='confirm').map(row=>row.platform).sort(),['telegram','vk'])
    assert.deepEqual(await (await page.request.get(url+'/api/posts/'+post.id+'/deliveries')).json(),[])
    await page.setViewportSize({width:390,height:844})
    await page.goto(url+'/#intake')
    const intakePage=page.getByRole('main')
    await intakePage.getByRole('heading',{name:'Входящие материалы'}).waitFor()
    await page.locator('header select.org-select').selectOption('parks')
    await intakePage.getByRole('button').filter({has:page.getByText(title,{exact:true})}).click()
    await intakePage.getByRole('button',{name:'Выбрать исходные выдержки'}).click()
    await intakePage.getByLabel('Место события').fill('Полевой маршрут')
    await intakePage.getByLabel('Варианты публикаций, по одному заголовку на строку').fill('Производный обзор')
    await intakePage.getByRole('button',{name:'Связать заявку и выбранные факты'}).click()
    await page.getByText('Создать материал из сохранённого повода',{exact:true}).click()
    await page.getByRole('button',{name:'Создать и открыть черновик'}).click()
    assert.equal(await dialog.getByLabel('Заголовок',{exact:true}).inputValue(),'Производный обзор')
    await editorStep(page,'Публикация')
    await dialog.getByText(/Этап подготовки и маршрут проверки/).click()
    await dialog.getByText('Назначенный маршрут согласования',{exact:true}).click()
    await dialog.getByLabel('Название маршрута',{exact:true}).fill('Проверка владельца')
    await dialog.getByRole('button',{name:'Добавить согласующего'}).click()
    await dialog.getByLabel('Название шага 1').fill('Проверить оригиналы')
    await dialog.getByRole('button',{name:'Сохранить шаблон'}).click()
    await dialog.getByRole('option',{name:'Проверка владельца'}).waitFor({state:'attached'})
    await dialog.getByRole('button',{name:'Назначить выбранный маршрут'}).click()
    await dialog.getByRole('button',{name:'Согласовать шаг'}).click()
    await dialog.getByText(/Проверить оригиналы.*Согласовано/).waitFor()
    await button('Закрыть редактор').click()
    await page.goto(url+'/#calendar')
    await page.getByRole('button',{name:'Новый пост',exact:true}).click()
    await dialog.getByLabel('Заголовок',{exact:true}).fill('Оперативная заметка')
    await dialog.getByLabel('Текст поста',{exact:true}).fill('Сохранённая версия для ручного размещения.')
    await editorStep(page,'Публикация')
    const manual=dialog.getByRole('region',{name:'Ручная публикация'})
    await manual.getByRole('button',{name:'Отметить готовым к размещению'}).click()
    await manual.getByRole('button',{name:'Подтвердить ручное размещение · Telegram'}).click()
    await manual.getByRole('button',{name:'Размещение подтверждено · Telegram'}).waitFor()
    const quick=(await posts()).filter(item=>item.title==='Оперативная заметка')
    assert.equal(quick.length,1)
    assert.equal(quick[0].body,'Сохранённая версия для ручного размещения.')
    assert.equal(quick[0].status,'published')
    assert.equal(quick[0].placed.length,1)
    assert.deepEqual(await (await page.request.get(url+'/api/posts/'+quick[0].id+'/deliveries')).json(),[])

  }finally{
    await browser?.close()
    if(server.exitCode===null && server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await pg.stop()
  }
})
