import {verifyReportDownloads} from './report-downloads.mjs'
import {verifyPlacementStatistics,verifyStatisticsReport} from './placement-statistics.mjs'
import {verifyTelegramPhoto} from './telegram-photo.mjs'
import {verifyTelegram} from './telegram-delivery.mjs'
import {verifyDeliveries} from './deliveries.mjs'
import {verifyEditorSaveReplay} from './editor-save-replay.mjs'
import {verifyMobileUploads} from './mobile-uploads.mjs'
import {verifyChannelFiles} from './channel-files.mjs'
import {verifySeriesWeek} from './series-week.mjs'
async function openCalendarFilters(page){
 const toggle=page.getByRole('button',{name:/^Фильтры/})
 if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click()
}
import EmbeddedPostgres from 'embedded-postgres'
import {launchTestBrowser} from './test-browser.mjs'
import { mkdtemp, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve, basename } from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { randomUUID, randomBytes, scryptSync, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { Client } from 'pg'
const dir=await mkdtemp(join(tmpdir(),'planner-integration-'))
const secret=randomUUID()
const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),user:'postgres',password:secret,port:55439,persistent:false,initdbFlags:['--encoding=UTF8']})
let server,browser
let restoredCluster,originalStopped=false
let fileRoot=join(dir,'files')
const url='http://127.0.0.1:35179'
async function startServer() {
 server=spawn(process.execPath,['server/app.ts'],{stdio:'inherit',env:{...process.env,DATABASE_URL:'postgresql://postgres:'+secret+'@127.0.0.1:55439/postgres',BOOTSTRAP_KEY:secret,COOKIE_SECURE:'false',PORT:'35179',FILE_ROOT:fileRoot}})
 for(let i=0;i<80;i++){
   if(server.exitCode!==null) throw new Error('API завершился до готовности')
   if(await fetch(url+'/api/health').then(r=>r.ok).catch(()=>false)) return
   await new Promise(r=>setTimeout(r,250))
 }
 throw new Error('API не прошёл проверку готовности')
}
async function stopServer() {
 if(!server || server.exitCode!==null || server.signalCode!==null) return
 const stopped=once(server,'exit')
 server.kill()
 await stopped
}
try {
 await pg.initialise()
 await pg.start()
 const queueEnv={...process.env,DATABASE_URL:'postgresql://postgres:'+secret+'@127.0.0.1:55439/postgres'}
 const producer=await promisify(execFile)(process.execPath,['tests/queue-restart.mjs','create'],{env:queueEnv})
 await promisify(execFile)(process.execPath,['tests/queue-restart.mjs','verify',producer.stdout],{env:queueEnv})
 await startServer()
 const probeUrl='http://127.0.0.1:35180/health'
 const worker=spawn(process.execPath,['server/scan-quarantine.mjs'],{stdio:'inherit',
   env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,DATABASE_URL:queueEnv.DATABASE_URL,
     FILE_ROOT:fileRoot,WORKER_HEALTH_PORT:'35180'}})
 try {
   for(let i=0;i<80;i++){
     if(worker.exitCode!==null)throw new Error('Воркер завершился до готовности')
     if(await fetch(probeUrl).then(r=>r.ok).catch(()=>false))break
     await new Promise(resolve=>setTimeout(resolve,250))
   }
   assert.equal((await fetch(probeUrl)).status,200)
   const monitor=new Client({connectionString:queueEnv.DATABASE_URL})
   await monitor.connect()
   try{
     const report=await monitor.query('SELECT connections FROM delivery_worker_presence')
     assert.deepEqual(report.rows,[{connections:[]}])
   }finally{await monitor.end()}
 } finally {
   if(worker.exitCode===null && worker.signalCode===null){
     const stopped=once(worker,'exit');worker.kill();await stopped
   }
 }
 assert.equal(await fetch(probeUrl).then(r=>r.ok).catch(()=>false),false)
 assert.equal((await fetch(url+'/api/health')).status,200)
 assert.equal((await fetch(url+'/api/posts')).status,401)
 browser=await launchTestBrowser()
 const context=await browser.newContext(); const page=await context.newPage()
 await page.goto(url)
 await page.getByLabel('Ключ установки').fill(secret)
 await page.getByLabel('Логин').fill('testadmin')
 await page.getByLabel('Пароль',{exact:true}).fill(secret)
 await page.getByRole('button',{name:'Создать администратора'}).click()
 await page.getByRole('heading',{name:'Контент-план'}).waitFor()
 assert.equal((await (await page.request.get(url+'/api/workspace')).json()).channels.length,6)
 await verifyEditorSaveReplay(page,url)
 await page.getByRole('link',{name:'Настройки'}).click()
 const setup=page.getByRole('region',{name:'Первичная настройка каналов'})
 await setup.getByRole('button',{name:'Начать настройку'}).click()
 for(let step=1;step<=3;step++) {
   await setup.getByRole('heading',{name:new RegExp('^Шаг '+step+' из 6')}).waitFor()
   await setup.getByRole('button',{name:'Сохранить канал'}).click()
 }
 const fourth=setup.getByRole('heading',{name:/^Шаг 4 из 6/})
 const expectedFourth=await fourth.innerText()
 await page.reload()
 await setup.getByRole('button',{name:'Продолжить настройку'}).click()
 assert.equal(await fourth.innerText(),expectedFourth)
 for(let step=4;step<=6;step++) {
   await setup.getByRole('heading',{name:new RegExp('^Шаг '+step+' из 6')}).waitFor()
   await setup.getByRole('button',{name:'Сохранить канал'}).click()
 }
 await setup.getByText('Настроено каналов 6 из 6').waitFor()
 const settings=page.getByRole('region',{name:/Министерство природных/})
 await settings.getByLabel('Название организации').fill('Министерство · тестовое название')
 await settings.getByRole('button',{name:'Сохранить название'}).click()
 const renamed=page.getByRole('region',{name:'Министерство · тестовое название'})
 const channel=renamed.getByRole('group',{name:'Telegram'})
 await channel.getByLabel('Внешний идентификатор').fill('test-channel')
 await channel.getByRole('button',{name:'Сохранить канал'}).click()
 await renamed.getByText('Сохранено',{exact:true}).nth(1).waitFor()
 await page.reload()
 assert.equal(await channel.getByLabel('Внешний идентификатор').inputValue(),'test-channel')
 const workspace=async()=>(await page.request.get(url+'/api/workspace')).json()
 const settingsSnapshot=await workspace()
 await renamed.getByText('Добавить сотрудника').click()
 await renamed.getByLabel('Логин сотрудника').fill('staff-editor')
 await renamed.getByLabel('Пароль сотрудника').fill(secret)
 await renamed.getByRole('button',{name:'Создать учётную запись'}).click()
 await renamed.getByText('Создана учётная запись staff-editor').waitFor()
 const passwordFixture=new Client({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
 await passwordFixture.connect()
 const staff=await browser.newContext()
 try {
   const currentHashes=await passwordFixture.query('SELECT hash FROM users')
   assert.equal(currentHashes.rows.length,2)
   assert.ok(currentHashes.rows.every(row=>row.hash.startsWith('$argon2id$')))
   const legacySalt=randomBytes(16).toString('hex')
   const legacy=legacySalt+':'+scryptSync(secret,legacySalt,64).toString('hex')
   await passwordFixture.query('UPDATE users SET hash=$1 WHERE login=$2',[legacy,'staff-editor'])
   const staffPage=await staff.newPage()
   await staffPage.goto(url)
   await staffPage.getByLabel('Логин').fill('staff-editor')
   await staffPage.getByLabel('Пароль',{exact:true}).fill(secret)
   await staffPage.getByRole('button',{name:'Войти'}).click()
   await staffPage.getByRole('heading',{name:'Контент-план'}).waitFor()
   assert.equal((await staff.request.put(url+'/api/delivery-control',{headers:{'x-editor-request':'1'},data:{revision:1,paused:false}})).status(),403)
   const upgradedHash=await passwordFixture.query('SELECT hash FROM users WHERE login=$1',['staff-editor'])
   assert.ok(upgradedHash.rows[0].hash.startsWith('$argon2id$'))
   const visible=await (await staff.request.get(url+'/api/workspace')).json()
   assert.deepEqual(visible.organizations.map(org=>[org.id,org.role]),[['ministry','editor']])
   assert.equal(visible.channels.length,3)
   const denied=await staff.request.post(url+'/api/organizations/ministry/members',{headers:{'x-editor-request':'1'},data:{login:'another',password:secret,role:'approver'}})
   assert.equal(denied.status(),403)
   const orgAccess=url+'/api/organizations/parks/members/assign'
   const assignment={headers:{'x-editor-request':'1'},data:{login:'staff-editor',role:'approver'}}
   assert.equal((await staff.request.post(orgAccess,assignment)).status(),403)
   const parks=page.getByRole('region',{name:/Объединение ООПТ/})
   await parks.getByText('Добавить сотрудника').click()
   await parks.getByLabel('Учётная запись',{exact:true}).selectOption('existing')
   await parks.getByLabel('Логин сотрудника').fill('staff-editor')
   await parks.getByLabel('Роль',{exact:true}).selectOption('approver')
   await parks.getByRole('button',{name:'Предоставить доступ'}).click()
   await parks.getByText('Предоставлен доступ пользователю staff-editor').waitFor()
   assert.equal((await page.request.post(orgAccess,assignment)).status(),409)
   const granted=await (await staff.request.get(url+'/api/workspace')).json()
   assert.deepEqual(granted.organizations.map(org=>[org.id,org.role]),[['ministry','editor'],['parks','approver']])
   assert.equal(granted.channels.length,6)
   for(const organization of ['ministry','parks']) {
     const path=url+'/api/posts/'+randomUUID()
     const headers={'x-editor-request':'1'}
     const title='Проверка роли · '+organization
     const created=await page.request.put(path,{headers,data:{organization,title,body:'',date:'',status:'review',platforms:['telegram']}})
     assert.equal(created.status(),200)
     const {revision}=await created.json()
     await staffPage.reload()
     await staffPage.getByRole('button',{name:'Открыть пост «'+title+'»'}).click()
     await staffPage.getByRole('dialog').waitFor()
     const approve=staffPage.getByRole('button',{name:'Согласовать сохранённую версию'})
     assert.equal(await approve.count(),organization==='parks'?1:0)
     assert.equal(await staffPage.getByText('Вернуть на доработку',{exact:true}).count(),organization==='parks'?1:0)
     if(organization==='ministry') assert.equal((await staff.request.post(path+'/workflow',{headers,data:{kind:'approve',revision}})).status(),403)
     await staffPage.getByRole('button',{name:'Закрыть редактор'}).click()
     assert.equal((await page.request.delete(path+'?revision='+revision,{headers})).status(),200)
   }
   await parks.getByRole('button',{name:'Показать сотрудников'}).click()
   const staffRole=parks.getByLabel('Роль staff-editor')
   await staffRole.selectOption('editor')
   await page.waitForFunction(()=>document.querySelector('select[aria-label="Роль staff-editor"]')?.value==='editor')
   const changed=await (await staff.request.get(url+'/api/workspace')).json()
   assert.equal(changed.organizations.find(org=>org.id==='parks').role,'editor')
   page.once('dialog',dialog=>dialog.accept())
   await parks.getByRole('button',{name:'Отозвать доступ staff-editor'}).click()
   await staffRole.waitFor({state:'detached'})
   const revoked=await (await staff.request.get(url+'/api/workspace')).json()
   assert.deepEqual(revoked.organizations.map(org=>org.id),['ministry'])
   assert.equal(revoked.channels.length,3)
   await renamed.getByRole('button',{name:'Показать сотрудников'}).click()
   page.once('dialog',dialog=>dialog.accept())
   await renamed.getByRole('button',{name:'Отозвать доступ staff-editor'}).click()
   await renamed.getByLabel('Роль staff-editor').waitFor({state:'detached'})
   await staffPage.reload()
   await staffPage.getByRole('heading',{name:'Нет доступных организаций'}).waitFor()
   assert.equal(await staffPage.getByRole('button',{name:'Новый пост'}).count(),0)
   assert.equal((await page.request.post(orgAccess,assignment)).status(),200)
   await staffPage.getByRole('button',{name:'Обновить доступ'}).click()
   await staffPage.getByRole('heading',{name:'Контент-план'}).waitFor()
   await staffPage.getByRole('button',{name:'Новый пост',exact:true}).click()
   assert.equal(await staffPage.getByRole('dialog').getByRole('combobox',{name:/Организация/}).inputValue(),'parks')
 } finally { await staff.close(); await passwordFixture.end() }
 const ministry=settingsSnapshot.organizations.find(org=>org.id==='ministry')
 const telegram=settingsSnapshot.channels.find(item=>item.id==='ministry-telegram')
 const trySettingsChange=async(offset)=>{
   for(const [path,fields,revision] of [
     ['/organizations/ministry',{name:'Затёртое название'},ministry.revision],
     ['/channels/ministry-telegram',{url:'',external_id:'overwritten'},telegram.revision]
   ]) {
     const response=await page.request.patch(url+'/api'+path,{headers:{'x-editor-request':'1'},data:{...fields,revision:revision+offset}})
     assert.equal(response.status(),409)
   }
   const actual=await workspace()
   assert.equal(actual.organizations.find(org=>org.id===ministry.id).name,ministry.name)
   assert.deepEqual(actual.channels.find(item=>item.id===telegram.id),telegram)
 }
 await trySettingsChange(-1)
 const fixture=new Client({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
 await fixture.connect()
 try {
   await fixture.query("UPDATE memberships SET role='editor' WHERE org_id='ministry' AND user_id=$1",[settingsSnapshot.user.id])
   await trySettingsChange(0)
   await page.reload()
   assert.equal(await channel.getByLabel('Внешний идентификатор').isDisabled(),true)
 } finally {
   await fixture.query("UPDATE memberships SET role='admin' WHERE org_id='ministry' AND user_id=$1",[settingsSnapshot.user.id])
   await fixture.end()
 }
 await page.getByRole('link',{name:'Календарь'}).click()
 const midnightContext=await browser.newContext({storageState:await page.context().storageState()})
 const midnightPage=await midnightContext.newPage()
 try {
   await midnightPage.clock.install({time:new Date('2026-12-06T20:59:50Z')})
   await midnightPage.goto(url)
   const current=midnightPage.locator('.calendar-grid.week .current time')
   await current.waitFor()
   assert.equal(await current.getAttribute('datetime'),'2026-12-06')
   const period=await midnightPage.locator('#period-title').innerText()
   await midnightPage.clock.fastForward(11000)
   await current.waitFor({state:'detached'})
   assert.equal(await midnightPage.locator('#period-title').innerText(),period)
   await midnightPage.getByRole('button',{name:'Сегодня',exact:true}).click()
   assert.equal(await current.getAttribute('datetime'),'2026-12-07')
   await midnightPage.clock.setSystemTime(new Date('2026-12-31T20:59:50Z'))
   await midnightPage.getByRole('link',{name:'Аналитика',exact:true}).click()
   const startDate=midnightPage.getByLabel('С',{exact:true})
   assert.equal(await startDate.inputValue(),'2026-12-01')
   await midnightPage.clock.fastForward(20000)
   await midnightPage.waitForFunction(()=>document.querySelector('.analysis-filters input[type=date]')?.value==='2027-01-01')
   await midnightPage.getByLabel('Период',{exact:true}).selectOption('custom')
   await startDate.fill('2026-12-10')
   await midnightPage.clock.setSystemTime(new Date('2027-02-01T10:00:00Z'))
   await midnightPage.clock.fastForward(20000)
   assert.equal(await startDate.inputValue(),'2026-12-10')
 } finally { await midnightContext.close() }
 for(const [label,selector] of [['День','.calendar-grid.day'],['Список','.calendar-grid.list'],['Месяц','.calendar-grid.month'],['Неделя','.calendar-grid.week']]){
   await page.getByRole('button',{name:label,exact:true}).click()
   await page.locator(selector).waitFor()
 }

 await page.getByRole('button',{name:'Новый пост',exact:true}).click()
 await page.request.delete(url+'/api/session',{headers:{'x-editor-request':'1'}})
 await page.getByLabel('Заголовок',{exact:true}).fill('Проверка материала')
 await page.getByLabel('Пароль для продолжения').fill(secret)
 await page.getByRole('button',{name:'Продолжить сохранение'}).click()
 await page.getByText('Сохранено на сервере',{exact:true}).waitFor()
 await page.reload()
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).click()
 await page.getByLabel('Текст поста',{exact:true}).fill('Текст восстановленного черновика')
 await page.getByLabel('Формат материала',{exact:true}).selectOption('Фотоотчёт')
 await page.getByLabel('Хештеги',{exact:true}).fill('#природа')
 const testPng=await page.evaluate(()=>{
   const canvas=document.createElement('canvas')
   canvas.width=24; canvas.height=16
   const ctx=canvas.getContext('2d')
   ctx.fillStyle='green'; ctx.fillRect(0,0,24,16)
   return canvas.toDataURL('image/png').split(',')[1]
 })
 await page.getByRole('dialog').locator('input[type=file][accept*=avif]').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(testPng,'base64')})
 const preview=page.getByRole('img',{name:'Изображение публикации'})
 await preview.waitFor()
 await page.getByText('photo.png · Оригинал в карантине',{exact:true}).waitFor()
 await preview.evaluate(img=>img.decode())
 assert.equal(await preview.evaluate(img=>img.naturalWidth),24)
 await page.getByText('Подготовить обложку',{exact:true}).click()
 await page.getByLabel('Формат обложки').selectOption('Вертикальная карточка')
 await page.getByLabel('Логотип организации (PNG)').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:Buffer.from(testPng,'base64')})
 await page.getByLabel('Положение логотипа').selectOption('left')
 await page.getByLabel('Название шаблона обложки').fill('Вертикальный с логотипом')
 await page.getByRole('button',{name:'Сохранить оформление организации'}).click()
 await page.getByText('Шаблон сохранён для организации',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Закрыть редактор',exact:true}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).click()
 await page.getByText('Подготовить обложку',{exact:true}).click()
 await page.getByLabel('Шаблон обложки',{exact:true}).selectOption('Вертикальный с логотипом')
 await page.getByRole('button',{name:'Применить шаблон обложки'}).click()
 await page.getByText('Шаблон применён',{exact:true}).waitFor()
 assert.equal(await page.getByLabel('Формат обложки').inputValue(),'Вертикальная карточка')
 assert.equal(await page.getByLabel('Положение логотипа').inputValue(),'left')
 await page.getByText('Добавить текущий кадр в карусель').click()
 const coverDownloading=page.waitForEvent('download')
 await page.getByText('Скачать карусель ZIP (1)').click()
 assert.match((await coverDownloading).suggestedFilename(),/1080x1350\.zip$/)
 await page.getByText('Событие и редакционные сроки',{exact:true}).click()
 await page.getByRole('dialog').getByLabel('Дата события',{exact:true}).fill('2026-12-07')
 await page.getByLabel('Срок подготовки',{exact:true}).fill('2026-12-04')
 await page.getByLabel('Срок согласования',{exact:true}).fill('2026-12-06')
 await page.getByRole('dialog').getByRole('combobox',{name:/^Рубрика/}).selectOption('Новости')
 await page.getByRole('button',{name:'Закрыть редактор',exact:true}).click()
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).waitFor()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).waitFor()
 const scheduleContext=await browser.newContext({storageState:await page.context().storageState()})
 const schedulePage=await scheduleContext.newPage()
 try {
   await schedulePage.clock.install({time:new Date('2026-12-03T10:00:00Z')})
   await schedulePage.goto(url)
   await schedulePage.getByRole('button',{name:'Месяц',exact:true}).click()
   await openCalendarFilters(schedulePage)
   await schedulePage.getByRole('button',{name:'События и сроки',exact:true}).click()
   for(const [label,date] of [['Подготовка','2026-12-04'],['Согласование','2026-12-06'],['Событие','2026-12-07']]){
     const cell=schedulePage.locator('.day').filter({has:schedulePage.locator('time[datetime="'+date+'"]')})
     await cell.getByRole('button',{name:label+' · Проверка материала'}).waitFor()
   }
   await schedulePage.getByRole('button',{name:'Подготовка · Проверка материала'}).click()
   assert.equal(await schedulePage.getByLabel('Заголовок',{exact:true}).inputValue(),'Проверка материала')
 } finally { await scheduleContext.close() }
 const cardName='Открыть пост «Проверка материала»'
 const dayCells=page.locator('.calendar-grid.week .day')
 const bank=page.getByRole('complementary',{name:'Банк идей'})
 await openCalendarFilters(page)
 await page.getByLabel('Фильтр по формату').selectOption('none')
 await bank.getByRole('button',{name:cardName}).waitFor({state:'hidden'})
 await page.getByLabel('Фильтр по формату').selectOption('Фотоотчёт')
 await page.getByLabel('Фильтр по рубрике').selectOption('Новости')
 await page.getByLabel('Фильтр по статусу').selectOption('draft')
 await page.getByRole('group',{name:'Фильтры контент-плана'}).getByRole('button',{name:'Telegram'}).click()
 await bank.getByRole('button',{name:cardName}).waitFor()
 await page.getByLabel('Фильтр по рубрике').selectOption('ООПТ')
 await bank.getByRole('button',{name:cardName}).waitFor({state:'hidden'})
 await page.getByLabel('Фильтр по рубрике').selectOption('Новости')
 await page.getByLabel('Фильтр по статусу').selectOption('published')
 await bank.getByRole('button',{name:cardName}).waitFor({state:'hidden'})
 await page.getByLabel('Фильтр по статусу').selectOption('draft')
 for (const [source,destination] of [[bank,dayCells.nth(0)],[dayCells.nth(0),dayCells.nth(1)],[dayCells.nth(1),bank]]) {
   const expected=destination===bank?'':await destination.locator('time').getAttribute('datetime')
   const draggable=source.getByRole('button',{name:cardName})
   await draggable.scrollIntoViewIfNeeded()
   const bounds=await draggable.boundingBox()
   await page.mouse.move(bounds.x+8,bounds.y+8)
   await page.mouse.down()
   await page.mouse.move(bounds.x+20,bounds.y+9,{steps:5})
   await destination.scrollIntoViewIfNeeded()
   const target=await destination.boundingBox()
   await page.mouse.move(target.x+24,target.y+20,{steps:8})
   await page.mouse.move(target.x+25,target.y+21)
   if(source===bank){
     await page.route('**/api/posts/*/calendar-date',async route=>{
       const committed=await route.fetch()
       assert.equal(committed.status(),200)
       await route.abort('failed')
     },{times:1})
   }
   await page.mouse.up()
   await destination.getByRole('button',{name:cardName}).waitFor()
   await page.reload()
   await destination.getByRole('button',{name:cardName}).waitFor()
   const [stored]=await (await page.request.get(url+'/api/posts')).json()
   await destination.getByRole('button',{name:cardName,description:ministry.name}).getByText(ministry.name,{exact:true}).waitFor()
   if(expected && source===bank) {
     await page.getByLabel('Перейти к дате').fill('2031-04-15')
     await page.getByRole('searchbox',{name:'Поиск по материалам'}).fill(stored.title)
     const matches=page.getByRole('region',{name:'Совпадения в других периодах'})
     await matches.getByRole('button',{name:new RegExp(stored.title)}).click()
     await destination.getByRole('button',{name:cardName}).waitFor()
     assert.equal(await page.getByLabel('Перейти к дате').inputValue(),expected)
     await page.getByRole('searchbox',{name:'Поиск по материалам'}).fill('')
   }
   assert.equal(stored.date,expected)
   assert.match(stored.image,/^data:image\/webp;base64,/)
   await destination.getByRole('button',{name:cardName}).getByRole('img',{name:'Прикреплено изображение'}).waitFor()
   assert.deepEqual([stored.eventDate,stored.preparationDue,stored.approvalDue],['2026-12-07','2026-12-04','2026-12-06'])
   assert.match(await page.locator('.calendar-footer').innerText(),expected?/1 публикация/:/0 публикаций/)
 }
 const [post]=await (await page.request.get(url+'/api/posts')).json()
 assert.equal(post.body,"Текст восстановленного черновика")
 const save=()=>page.request.put(url+'/api/posts/'+post.id,{headers:{'x-editor-request':'1'},data:post})
 assert.equal((await save()).status(),200)
 assert.equal((await save()).status(),409)
 const http={headers:{'x-editor-request':'1'}}
 const endpoint=url+'/api/posts/'+post.id
 for(const platforms of [['telegram','telegram'],['telegram','youtube']]) {
   const invalid=await page.request.put(endpoint,{...http,data:{...post,revision:post.revision+1,platforms}})
   assert.equal(invalid.status(),422)
 }
 const updated=await page.request.put(endpoint,{...http,data:{...post,revision:post.revision+1,status:'review',platforms:['telegram','vk']}})
 assert.equal(updated.status(),200)
 await page.reload()
 // The saved calendar filter still selects drafts. The API change moved this material to review.
 await openCalendarFilters(page)
 assert.equal(await page.getByLabel('Фильтр по статусу').inputValue(),'draft')
 await page.getByLabel('Фильтр по статусу').selectOption('')
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).click()
 await page.getByText('Вернуть на доработку',{exact:true}).click()
 assert.equal(await page.getByRole('button',{name:'Подтвердить возврат'}).isDisabled(),true)
 await page.getByLabel('Замечание редактору').fill('Уточнить подпись')
 const returnResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===endpoint+'/workflow')
 await page.getByRole('button',{name:'Подтвердить возврат'}).click()
 assert.equal((await returnResponse).status(),200)
 await page.getByText('История согласования и размещений',{exact:true}).click()
 await page.getByText('Уточнить подпись',{exact:true}).waitFor()
 const [returned]=await (await page.request.get(url+'/api/posts')).json()
 assert.equal(returned.status,'draft')
 const correctedText='**Подпись** уточнена _после_ замечания <редактора>'
 await page.getByLabel('Текст поста',{exact:true}).fill(correctedText)
 await page.getByRole('dialog').getByRole('combobox',{name:/^Статус/}).selectOption('review')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 await page.getByRole('button',{name:cardName}).click()
 const {scanPass}=await import('../server/scan-quarantine.mjs')
 const {testDatabasePool:openScannerPool}=await import('./test-database-pool.mjs')
 const earlyScanner=openScannerPool({connectionString:queueEnv.DATABASE_URL})
 const expectedPhoto=Buffer.from(testPng,'base64')
 const inspectFixture=async path=>(await readFile(path)).equals(expectedPhoto)?'clean':'rejected'
 try{await scanPass(earlyScanner.pool,fileRoot,inspectFixture)}finally{await earlyScanner.closePool()}
 const releaseResponse=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/workflow'))
 await page.getByRole('button',{name:'Согласовать сохранённую версию'}).click()
 const approvedResponse=await releaseResponse
 assert.equal(approvedResponse.status(),200,await approvedResponse.text())
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:url})
 await page.getByRole('button',{name:'Скопировать текст для Telegram'}).click()
 assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll('\r\n','\n'),[post.title,'Подпись уточнена после замечания <редактора>','#природа'].join('\n\n'))
 await page.getByRole('button',{name:'Скопировать с оформлением для Telegram'}).click()
 await page.getByText('Текст с оформлением скопирован.',{exact:true}).waitFor()
 const copied=await page.evaluate(async()=>{
   const [item]=await navigator.clipboard.read()
   const doc=new DOMParser().parseFromString(await (await item.getType('text/html')).text(),'text/html')
   return {bold:doc.querySelector('strong')?.textContent,italic:doc.querySelector('em')?.textContent,
     literal:doc.body.textContent.includes('<редактора>'),breaks:doc.querySelectorAll('br').length}
 })
 assert.deepEqual(copied,{bold:'Подпись',italic:'после',literal:true,breaks:4})
 await page.getByRole('button',{name:'Подтвердить ручное размещение · Telegram'}).click()
 await page.getByRole('button',{name:'Размещение подтверждено · Telegram'}).waitFor()
 const getPost=async()=>(await (await page.request.get(url+'/api/posts')).json())[0]
 const partial=await getPost()
 assert.equal(partial.status,'ready')
 assert.equal(partial.placed.length,1)
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 const partialCard=page.getByRole('button',{name:cardName})
 await partialCard.getByText('Ожидает размещения: VK',{exact:true}).waitFor()
 assert.equal(await partialCard.locator('.platform.telegram').innerText(),'Telegram ✓')
 await partialCard.click()
 await page.getByRole('button',{name:'Подтвердить ручное размещение · VK'}).click()
 await page.getByRole('button',{name:'Размещение подтверждено · VK'}).waitFor()
 assert.equal((await getPost()).status,'published')
 const duplicate=await page.request.post(endpoint+'/workflow',{...http,data:{kind:'confirm',revision:partial.revision,channel:post.organization+'-vk'}})
 assert.equal((await duplicate.json()).placed.length,2)
 const history=new Client({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
 await history.connect()
 try {
   await history.query("UPDATE manual_placements SET confirmed_at=CASE WHEN channel_id LIKE '%telegram' THEN '2026-02-02 20:55Z'::timestamptz ELSE '2026-02-02 21:05Z'::timestamptz END WHERE material_id=$1",[post.id])
 } finally { await history.end() }
 await verifyPlacementStatistics(page,endpoint,partial.revision,post.organization+'-vk')
 const placements=await (await page.request.get(url+'/api/analytics/placements?start=2026-02-02&end=2026-02-03&organization=all')).json()
 assert.deepEqual(placements.sort((a,b)=>a.day-b.day),[{platform:'telegram',day:0,hour:23,count:1},{platform:'vk',day:1,hour:0,count:1}])
 const analytics=await context.newPage()
 await analytics.goto(url+'/#analytics')
 const dates=analytics.locator('input[type=date]')
 await dates.nth(0).fill('2026-02-02')
 await dates.nth(1).fill('2026-02-03')
 await analytics.locator('.heat-panel select').selectOption('vk')
 await analytics.locator('.heat-table td[title*="00:00 — 1"]').waitFor()
 await verifyStatisticsReport(analytics,url,post.organization)
 await verifyReportDownloads(analytics)
 // Use a dedicated planned material so the original backlog item remains available to later scenarios.
 const plannedId=randomUUID()
 const planFixture=new Client({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
 await planFixture.connect()
 try {
   await planFixture.query("INSERT INTO materials(id,org_id,title,planned_on,content) SELECT $1,org_id,title,'2026-02-02',content FROM materials WHERE id=$2",[plannedId,post.id])
   await planFixture.query("INSERT INTO material_approvals(material_id,revision,snapshot,approved_by,approved_at) SELECT $1,revision,jsonb_set(snapshot,'{date}',to_jsonb('2026-02-02'::text)),approved_by,'2026-02-02 12:00Z' FROM material_approvals WHERE material_id=$2 AND revision=$3",[plannedId,post.id,partial.revision])
   await planFixture.query("INSERT INTO manual_placements(material_id,revision,channel_id,confirmed_by,confirmed_at) SELECT $1,revision,channel_id,confirmed_by,confirmed_at FROM manual_placements WHERE material_id=$2 AND revision=$3",[plannedId,post.id,partial.revision])
   async function planValues(end,platform,organization=post.organization){
     const result=await page.request.get(url+'/api/analytics/statistics?'+new URLSearchParams({start:'2026-02-02',end,platform,organization,view:'groups'}))
     assert.equal(result.status(),200)
     const measures=new Map((await result.json()).plan)
     return ['Подготовлено материалов (согласовано за период)','По текущему календарю, размещений',
       'Подтверждено к концу периода по этому плану','Исполнение контент-плана'].map(label=>measures.get(label))
   }
   assert.deepEqual(await planValues('2026-02-02','all'),[1,2,1,'50 %'])
   assert.deepEqual(await planValues('2026-02-02','vk'),[1,1,0,'0 %'])
   assert.deepEqual(await planValues('2026-02-03','all'),[1,2,2,'100 %'])
   assert.deepEqual(await planValues('2026-02-03','all','parks'),[0,0,0,'Нет запланированных размещений'])
   await planFixture.query("UPDATE materials SET planned_on='2026-02-03' WHERE id=$1",[plannedId])
   assert.deepEqual(await planValues('2026-02-03','all'),[1,2,0,'0 %'])
 } finally {
   try {
     await planFixture.query('DELETE FROM manual_placements WHERE material_id=$1',[plannedId])
     await planFixture.query('DELETE FROM material_approvals WHERE material_id=$1',[plannedId])
     await planFixture.query('DELETE FROM materials WHERE id=$1',[plannedId])
   } finally { await planFixture.end() }
 }
 await analytics.close()
 assert.equal((await page.request.put(endpoint,{...http,data:{...partial,status:'review',body:'Изменённый текст'}})).status(),200)
 for(const revision of [partial.revision,partial.revision+1]) assert.equal((await page.request.post(endpoint+'/workflow',{...http,data:{kind:'confirm',revision,channel:post.organization+'-vk'}})).status(),409)
 await page.getByRole('button',{name:'Закрыть',exact:true}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 await page.getByRole('button',{name:'Открыть пост «Проверка материала»'}).click()
 await page.getByText('История согласования и размещений',{exact:true}).click()
 const historyRows=page.locator('details[open] ol li')
 await historyRows.filter({hasText:'Размещение · Telegram'}).waitFor()
 assert.equal(await historyRows.count(),4)
 for(const row of await historyRows.allTextContents()) assert.ok(row.includes('Версия '+(row.includes('Уточнить подпись')?returned.revision-1:partial.revision)+' · testadmin'))
 await page.getByRole('button',{name:'Открыть согласованный текст'}).click()
 const snapshot=page.getByRole('region',{name:'Согласованный текст'})
 await snapshot.waitFor()
 assert.ok((await snapshot.innerText()).includes('Подпись уточнена после замечания <редактора>'))
 assert.ok(!(await snapshot.innerText()).includes('Изменённый текст'))
 assert.equal(await page.getByLabel('Текст поста',{exact:true}).inputValue(),'Изменённый текст')
 await page.getByRole('button',{name:'Удалить пост'}).click()
 await page.getByRole('button',{name:'Подтвердить удаление'}).click()
 await page.getByRole('dialog').getByText('Удаление невозможно: у материала есть история согласования.').waitFor()
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 // Two tabs edit the same server revision. Preserve the second text separately.
 const second=await page.context().newPage()
 const tabErrors=[]
 for(const tab of [page,second]){
   tab.on('pageerror',error=>tabErrors.push(error.message))
   tab.on('response',response=>{if(response.status()>=400)tabErrors.push(response.status()+' '+new URL(response.url()).pathname)})
 }
 await Promise.all([page.reload(),second.goto(url)])
 for(const tab of [page,second]){
   try{await tab.getByRole('button',{name:'Открыть пост «Проверка материала»'}).click()}
   catch(error){console.error('Не удалось открыть карточку во вкладке',tab.url(),tabErrors,(await tab.locator('body').innerText()).slice(0,700));throw error}
 }
 await page.getByLabel('Текст поста',{exact:true}).fill('Первая вкладка')
 await page.getByText('Сохранено на сервере',{exact:true}).waitFor()
 await second.getByLabel('Текст поста',{exact:true}).fill('Вторая вкладка')
 await second.getByRole('button',{name:'Сохранить отдельную копию'}).waitFor()
 await second.reload()
 await second.getByRole('button',{name:'Сохранить отдельную копию'}).waitFor()
 assert.equal(await second.getByLabel('Текст поста',{exact:true}).inputValue(),'Вторая вкладка')
 await second.getByRole('button',{name:'Сохранить отдельную копию'}).click()
 await second.getByRole('dialog').waitFor({state:'hidden'})
 const copies=await (await page.request.get(url+'/api/posts')).json()
 assert.equal(copies.find(p=>p.id===post.id).body,'Первая вкладка')
 assert.equal(copies.find(p=>p.id!==post.id).body,'Вторая вкладка')
 await second.close()
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 const copy=copies.find(p=>p.id!==post.id)
 await page.getByRole('button',{name:'Открыть пост «'+copy.title+'»',exact:true}).filter({hasText:'Черновик'}).click()
 await page.getByLabel('Текст поста',{exact:true}).fill('Черновик для удаления')
 await page.getByText('Сохранено на сервере',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Удалить пост'}).click()
 await page.getByRole('button',{name:'Подтвердить удаление'}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 const remaining=await (await page.request.get(url+'/api/posts')).json()
 assert.deepEqual(remaining.map(p=>p.id),[post.id])
 await page.getByRole('button',{name:'Новый пост',exact:true}).click()
 await page.getByLabel('Текст поста',{exact:true}).fill('Пока без заголовка')
 await page.reload()
 await page.getByRole('dialog',{name:'Новый пост'}).waitFor()
 assert.equal(await page.getByLabel('Текст поста',{exact:true}).inputValue(),'Пока без заголовка')
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('button',{name:'Продолжить правку'}).click()
 assert.equal(await page.getByLabel('Текст поста',{exact:true}).inputValue(),'Пока без заголовка')
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('button',{name:'Закрыть без сохранения'}).click()
 await page.getByRole('button',{name:'Выйти'}).click()
 await page.getByRole('button',{name:'Войти'}).waitFor()
 assert.equal((await page.request.get(url+'/api/posts')).status(),401)
 await stopServer()
 await startServer()
 assert.deepEqual(await (await page.request.get(url+'/api/setup')).json(),{required:false})
 await page.reload()
 await page.getByLabel('Логин').fill('testadmin')
 await page.getByLabel('Пароль',{exact:true}).fill(secret)
 await page.getByRole('button',{name:'Войти'}).click()
 await page.getByRole('button',{name:cardName}).waitFor()
 const restored=await (await page.request.get(url+'/api/posts')).json()
 assert.deepEqual(restored,remaining)
 assert.equal((await (await page.request.get(endpoint+'/history')).json()).length,4)
 const restoredAccess=await workspace()
 assert.deepEqual(restoredAccess.organizations,settingsSnapshot.organizations)
 assert.deepEqual(restoredAccess.channels,settingsSnapshot.channels)
 const roster=await (await page.request.get(url+'/api/organizations/parks/members')).json()
 assert.ok(roster.some(member=>member.login==='staff-editor' && member.role==='approver'))
 const bytes=Buffer.from('Проверка восстановления файла')
 const asset=await (await page.request.post(url+'/api/assets',{...http,data:{org:'parks',name:'sample.txt',base64:bytes.toString('base64')}})).json()
 assert.equal(asset.state,'quarantine')
 await stopServer()
 const platform={win32:'windows',darwin:'darwin',linux:'linux'}[process.platform]
 const {pg_ctl}=await import('@embedded-postgres/'+platform+'-'+process.arch)
 await promisify(execFile)(pg_ctl,['stop','-D',join(dir,'pg'),'-m','fast','-w'])
 originalStopped=true
 const recovery=join(dir,'recovery')
 const archive=join(dir,'snapshot.tar')
 const sealed=join(dir,'snapshot.enc')
 const decrypted=join(dir,'recovered.tar')
 const run=promisify(execFile)
 const backupEnv={...process.env,BACKUP_KEY_HEX:randomBytes(32).toString('hex')}
 await run('tar',['-cf',archive,'-C',dir,'pg','files'])
 await run(process.execPath,['server/backup-archive.mjs','encrypt',archive,sealed],{env:backupEnv})
 await rm(archive)
 await run(process.execPath,['server/backup-archive.mjs','decrypt',sealed,decrypted],{env:backupEnv})
 await mkdir(recovery)
 await run('tar',['-xf',decrypted,'-C',recovery])
 fileRoot=join(recovery,'files')
 restoredCluster=new EmbeddedPostgres({databaseDir:join(recovery,'pg'),user:'postgres',password:secret,port:55439,persistent:false})
 await restoredCluster.start()
 const verifyFiles=()=>promisify(execFile)(process.execPath,['server/verify-restored-files.mjs'],{env:{
   ...process.env,RESTORED_DATABASE_URL:'postgresql://postgres:'+secret+'@127.0.0.1:55439/postgres',RESTORED_FILE_ROOT:fileRoot
 }})
 await writeFile(join(fileRoot,asset.id),Buffer.alloc(bytes.length))
 await assert.rejects(verifyFiles(),/Нарушена целостность файла/)
 await run('tar',['-xf',decrypted,'-C',recovery,'files/'+asset.id])
 const restoreUrl='postgresql://postgres:'+secret+'@127.0.0.1:55439/postgres'
 const filesProbe=new Client({connectionString:restoreUrl})
 await filesProbe.connect()
 try{
   const original=await filesProbe.query('SELECT content FROM materials WHERE id=$1',[post.id])
   const pageBytes=Buffer.from('Сведения первоисточника')
   const checksum=createHash('sha256').update(pageBytes).digest('hex')
   await filesProbe.query("INSERT INTO source_page_contents(org_id,hash,text_hash,raw,media_type,title,body) VALUES($1,$2,$2,$3,'text/plain','',$4)",
     [post.organization,checksum,pageBytes,pageBytes.toString()])
   await filesProbe.query("UPDATE source_page_contents SET raw=$1 WHERE org_id=$2 AND hash=$3",[Buffer.from('Подменённый текст'),post.organization,checksum])
   await assert.rejects(verifyFiles(),/Нарушена целостность оригинала страницы/)
   await filesProbe.query('UPDATE source_page_contents SET raw=$1 WHERE org_id=$2 AND hash=$3',[pageBytes,post.organization,checksum])
   await filesProbe.query("UPDATE materials SET content=jsonb_set(content,'{sources}',$2::jsonb) WHERE id=$1",[post.id,JSON.stringify([{snapshotId:randomUUID(),url:'https://example.org/article'}])])
   try{await assert.rejects(verifyFiles(),/Нарушена связь материала со снимком источника/)}
   finally{await filesProbe.query('UPDATE materials SET content=$2 WHERE id=$1',[post.id,original.rows[0].content])}
   await filesProbe.query("UPDATE materials SET content=jsonb_set(content,'{imageAssetId}',to_jsonb($2::text)) WHERE id=$1",[post.id,randomUUID()])
   try{await assert.rejects(verifyFiles(),/Нарушена связь материала с файлом/)}
   finally{await filesProbe.query('UPDATE materials SET content=$2 WHERE id=$1',[post.id,original.rows[0].content])}
 }finally{await filesProbe.end()}
 await verifyFiles()
 await promisify(execFile)(process.execPath,['server/prepare-restored-db.mjs'],{env:{
   ...process.env,RESTORED_DATABASE_URL:'postgresql://postgres:'+secret+'@127.0.0.1:55439/postgres'
 }})
 await startServer()
 assert.equal((await page.request.get(url+'/api/posts')).status(),401)
 await page.reload()
 await page.getByLabel('Логин').fill('testadmin')
 await page.getByLabel('Пароль',{exact:true}).fill(secret)
 await page.getByRole('button',{name:'Войти'}).click()
 await page.getByRole('button',{name:cardName}).waitFor()
 assert.deepEqual(await (await page.request.get(url+'/api/posts')).json(),remaining)
 assert.equal((await (await page.request.get(endpoint+'/history')).json()).length,4)
 const restoredGate=await (await page.request.get(url+'/api/delivery-control')).json()
 assert.equal(restoredGate.paused,true)
 assert.ok(restoredGate.recoveryId)
 assert.equal((await page.request.put(url+'/api/delivery-control',{headers:{'x-editor-request':'1'},
   data:{paused:false,revision:restoredGate.revision}})).status(),409)
 const restoreGuard=(...args)=>run(process.execPath,['server/prepare-restored-db.mjs',...args],{env:{...process.env,RESTORED_DATABASE_URL:restoreUrl}})
 const restoreReport=JSON.parse((await restoreGuard('status')).stdout)
 assert.equal(restoreReport.recoveryId,restoredGate.recoveryId)
 await assert.rejects(restoreGuard('release','--id',restoredGate.recoveryId))
 await restoreGuard('reconcile','--id',restoredGate.recoveryId,'--fingerprint',restoreReport.fingerprint,'--note','Сверка изолированного стенда')
 await restoreGuard('release','--id',restoredGate.recoveryId)
 const releasedGate=await (await page.request.get(url+'/api/delivery-control')).json()
 assert.equal(releasedGate.paused,true)
 assert.equal(releasedGate.recoveryId,null)
 const inspection=new Client({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
 await inspection.connect()
 try {
   const metadata=await inspection.query('SELECT name,bytes,state FROM assets WHERE id=$1',[asset.id])
   assert.deepEqual(metadata.rows,[{name:'sample.txt',bytes:bytes.length,state:'quarantine'}])
   const download=url+'/api/assets/'+asset.id+'/download'
   await page.getByRole('button',{name:cardName}).click()
   await page.getByRole('link',{name:'Скачать оригинал · photo.png'}).waitFor()
   assert.equal((await page.request.get(download)).status(),409)
   const {scanPass,registerScanWorker}=await import('../server/scan-quarantine.mjs')
   const {testDatabasePool}=await import('./test-database-pool.mjs')
   const {pool:scannerPool,closePool}=testDatabasePool({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret})
   try {
     await assert.rejects(scanPass(scannerPool,fileRoot,async()=>{throw new Error('Сканер недоступен')}),/непроверенные файлы/)
     assert.equal((await page.request.get(download)).status(),409)
     const {openQueue,quarantineQueue}=await import('../server/queue.mjs')
     const boss=await openQueue(queueEnv.DATABASE_URL)
     try {
       await registerScanWorker(boss,scannerPool,fileRoot,inspectFixture)
       const jobId=await boss.send(quarantineQueue,{})
       let state
       for(let attempt=0;attempt<80;attempt++){
         state=(await boss.getJobById(quarantineQueue,jobId))?.state
         if(state==='completed') break
         await new Promise(resolve=>setTimeout(resolve,250))
       }
       assert.equal(state,'completed')
     } finally {await boss.stop()}
     assert.equal((await page.request.get(url+'/api/assets/'+asset.id+'/download')).status(),409)
   } finally { await closePool() }
   const link=page.getByRole('link',{name:'Скачать оригинал · photo.png'})
   await link.waitFor()
   const response=await page.request.get(new URL(await link.getAttribute('href'),url).href)
   assert.equal(response.status(),200)
   assert.deepEqual(await response.body(),Buffer.from(testPng,'base64'))
 } finally { await inspection.end() }
 assert.deepEqual(await readFile(join(fileRoot,asset.id)),bytes)
 assert.deepEqual(await readFile(join(fileRoot,post.imageAssetId)),Buffer.from(testPng,'base64'))
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('link',{name:'Настройки'}).click()
 await renamed.getByText('Каталог рубрик',{exact:true}).click()
 await renamed.getByLabel('Название копии').fill('Вести министерства')
 await renamed.getByLabel('Подпись рубрики').fill('Пресс-служба министерства')
 await renamed.getByRole('button',{name:'Создать копию рубрики'}).click()
 await renamed.getByText('Рубрика добавлена').waitFor()
 await renamed.getByLabel('Дополнительная площадка').selectOption('youtube')
 await renamed.getByRole('button',{name:'Добавить площадку'}).click()
 await renamed.getByRole('group',{name:'YouTube'}).waitFor()
 await page.getByRole('link',{name:'Календарь'}).click()
 // The previous calendar session selected news photo reports. This fixture uses its own rubric.
 await openCalendarFilters(page)
 await page.getByLabel('Фильтр по формату').selectOption('')
 await page.getByLabel('Фильтр по рубрике').selectOption('')
 await page.getByRole('button',{name:'Новый пост',exact:true}).click()
 const youtube=page.getByRole('checkbox',{name:'YouTube'})
 await youtube.check()
 await page.getByRole('dialog').getByRole('combobox',{name:/^Рубрика/}).selectOption('Вести министерства')
 await page.locator('.network-copy').getByText('Пресс-служба министерства').waitFor()
 await page.getByRole('dialog').getByRole('combobox',{name:/^Статус/}).selectOption('review')
 await page.getByLabel('Заголовок',{exact:true}).fill('Видеоновость')
 await page.getByText('Сохранено на сервере',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('dialog').waitFor({state:'hidden'})
 await page.reload()
 await page.getByRole('button',{name:'Открыть пост «Видеоновость»'}).getByText('YouTube',{exact:true}).waitFor()
 await page.getByRole('button',{name:'Открыть пост «Видеоновость»'}).click()
 await page.getByRole('button',{name:'Согласовать сохранённую версию'}).click()
 await page.getByRole('button',{name:'Подтвердить ручное размещение · YouTube'}).waitFor()
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 assert.deepEqual((await workspace()).channels.filter(c=>c.platform==='youtube').map(c=>c.org_id),['ministry'])
 await page.getByRole('link',{name:'Настройки'}).click()
 await renamed.getByText('Каталог рубрик',{exact:true}).click()
 await renamed.getByLabel('Подпись · Вести министерства').fill('Новая подпись министерства')
 await renamed.getByRole('button',{name:'Сохранить подпись · Вести министерства'}).click()
 await renamed.getByText('Подпись сохранена',{exact:true}).waitFor()
 await renamed.getByLabel('Исходная рубрика').selectOption('Вести министерства')
 assert.equal(await renamed.getByLabel('Подпись рубрики',{exact:true}).inputValue(),'Новая подпись министерства')
 await renamed.getByLabel('Название копии').fill('Архив вестей')
 await renamed.getByLabel('Подпись рубрики',{exact:true}).fill('Архивная редакция')
 await renamed.getByRole('button',{name:'Создать копию рубрики'}).click()
 await renamed.getByLabel('Подпись · Архив вестей').waitFor()
 const rubricRows=(await workspace()).rubrics
 assert.equal(rubricRows.find(row=>row.name==='Архив вестей').signature,'Архивная редакция')
 assert.equal(rubricRows.find(row=>row.name==='Вести министерства').signature,'Новая подпись министерства')
 const existingVideo=(await (await page.request.get(url+'/api/posts')).json()).find(p=>p.title==='Видеоновость')
 assert.equal(existingVideo.rubricSignature,'Пресс-служба министерства')
 await page.getByRole('link',{name:'Календарь'}).click()
 await page.getByRole('button',{name:'Открыть пост «Видеоновость»'}).click()
 await page.getByText('История согласования и размещений',{exact:true}).click()
 await page.getByRole('button',{name:'Открыть согласованный текст'}).click()
 const approvedVideo=page.getByRole('region',{name:'Согласованный текст'})
 await approvedVideo.waitFor()
 assert.equal(await approvedVideo.getByText('Пресс-служба министерства',{exact:false}).count()>0,true)
 assert.equal(await approvedVideo.getByText('Новая подпись министерства',{exact:false}).count(),0)
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('link',{name:'Настройки'}).click()
 const parksSettings=page.getByRole('region',{name:/Объединение ООПТ/})
 await parksSettings.getByLabel('Дополнительная площадка').selectOption('tiktok')
 await parksSettings.getByRole('button',{name:'Добавить площадку'}).click()
 await parksSettings.getByRole('group',{name:'TikTok'}).waitFor()
 await page.getByRole('link',{name:'Календарь'}).click()
 await openCalendarFilters(page)
 await page.getByRole('button',{name:'TikTok',exact:true}).click()
 await page.getByRole('button',{name:'Новый пост',exact:true}).click()
 const draftOrg=page.getByRole('dialog').getByRole('combobox',{name:/Организация/})
 assert.equal(await draftOrg.inputValue(),'parks')
 assert.equal(await page.getByRole('dialog').getByRole('option',{name:'Вести министерства',exact:true}).count(),0)
 assert.ok(await page.getByRole('checkbox',{name:'TikTok'}).isChecked())
 await draftOrg.selectOption('ministry')
 await page.getByText('Выберите хотя бы одну площадку').waitFor()
 await page.getByRole('checkbox',{name:'Telegram'}).check()
 const draftRubric=page.getByRole('dialog').getByRole('combobox',{name:/^Рубрика/})
 await draftRubric.selectOption('Вести министерства')
 await page.locator('.network-copy').getByText('Новая подпись министерства').waitFor()
 await draftOrg.selectOption('parks')
 assert.equal(await draftRubric.inputValue(),'')
 assert.equal(await page.locator('.network-copy').getByText('Пресс-служба министерства').count(),0)
 assert.ok(await page.getByRole('checkbox',{name:'Telegram'}).isChecked())
 await page.getByRole('button',{name:'Закрыть редактор'}).click()
 await page.getByRole('button',{name:'Закрыть без сохранения'}).click()
 await page.getByLabel('Организация',{exact:true}).selectOption('ministry')
 assert.equal(await page.getByRole('button',{name:'TikTok',exact:true}).count(),0)
 assert.equal(await page.getByRole('button',{name:'Все площадки'}).getAttribute('aria-pressed'),'true')
 await page.getByRole('button',{name:'Новый пост',exact:true}).click()
 await page.getByLabel('Настроить шаблоны').click()
 const layout='Сообщение министерства\n{текст}\n{тег}'
 await page.getByRole('textbox',{name:'Оформление',exact:true}).fill(layout)
 await page.getByLabel('Обязательный тег').fill('#Министерство')
 await page.getByRole('button',{name:'Сохранить шаблон'}).click()
 await page.getByText('Шаблон сохранён для Telegram.',{exact:true}).waitFor()
 const scopeSelector=page.locator('.template-fields select')
 await scopeSelector.selectOption('Вести министерства')
 await page.getByRole('textbox',{name:'Оформление',exact:true}).fill('{заголовок}\n{текст}\n{подпись}\n{тег}')
 await page.getByLabel('Обязательный тег').fill('#Вести')
 const savedTemplate=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/template'))
 await page.getByRole('button',{name:'Сохранить шаблон'}).click()
 assert.equal((await savedTemplate).status(),200)
 const another=await browser.newContext()
 try {
   const reader=await another.newPage()
   await reader.goto(url)
   await reader.getByLabel('Логин').fill('testadmin')
   await reader.getByLabel('Пароль',{exact:true}).fill(secret)
   await reader.getByRole('button',{name:'Войти'}).click()
   await reader.getByRole('button',{name:'Новый пост',exact:true}).click()
   await reader.getByLabel('Настроить шаблоны').click()
   assert.equal(await reader.getByRole('textbox',{name:'Оформление',exact:true}).inputValue(),layout)
   const pendingLayout='Несохранённое оформление министерства {текст}'
   await reader.getByRole('textbox',{name:'Оформление',exact:true}).fill(pendingLayout)
   await reader.getByRole('dialog').getByRole('combobox',{name:/Организация/}).selectOption('parks')
   assert.notEqual(await reader.getByRole('textbox',{name:'Оформление',exact:true}).inputValue(),pendingLayout)
   await reader.getByRole('dialog').getByRole('combobox',{name:/Организация/}).selectOption('ministry')
   assert.equal(await reader.getByRole('textbox',{name:'Оформление',exact:true}).inputValue(),pendingLayout)
   await reader.getByLabel('Настроить шаблоны').click()
   await reader.getByRole('dialog').getByRole('combobox',{name:/^Рубрика/}).selectOption('Вести министерства')
   await reader.getByLabel('Заголовок',{exact:true}).fill('Итоги акции')
   await reader.getByLabel('Текст поста',{exact:true}).fill('Материал подготовлен.')
   const adaptation='**/api/editor-ai'
   let respond, intercepted
   const received=new Promise(resolve=>{intercepted=resolve})
   const release=new Promise(resolve=>{respond=resolve})
   await reader.route(adaptation,async route=>{
     intercepted(route.request().postDataJSON())
     await release
     await route.fulfill({json:{body:'Материал подготовлен.',versions:{telegram:'Версия помощника.'},hashtags:['#акция']}})
   })
   try{
     await reader.getByRole('button',{name:'Адаптировать',exact:true}).click()
     assert.equal((await received).action,'adapt')
     assert.equal(await reader.getByLabel('Текст поста',{exact:true}).isDisabled(),true)
     respond()
     await reader.getByRole('heading',{name:'Сверка адаптации'}).waitFor()
     await reader.getByText(/Версия помощника\./).waitFor()
     await reader.getByRole('button',{name:'Подтверждаю соответствие исходным фактам и смыслу'}).click()
   }finally{respond();await reader.unroute(adaptation)}
   await reader.getByRole('checkbox',{name:'VK',exact:true}).check()
   await reader.getByRole('checkbox',{name:'Макс',exact:true}).check()
   await reader.getByRole('dialog').getByRole('button',{name:'VK',exact:true}).click()
   await reader.getByLabel('Редактируемая версия').selectOption('channel')
   await reader.getByLabel('Текст поста',{exact:true}).fill('Ручная редакция для ВК')
   await reader.getByRole('button',{name:'Применить шаблоны'}).click()
   assert.equal(await reader.getByLabel('Текст поста',{exact:true}).inputValue(),'Ручная редакция для ВК')
   await reader.getByRole('dialog').getByRole('button',{name:'Макс',exact:true}).click()
   const maxText=await reader.getByLabel('Текст поста',{exact:true}).inputValue()
   assert.ok(maxText.includes('Материал подготовлен.'))
   await reader.getByLabel('Фото из материалов организации').selectOption(post.imageAssetId)
   await reader.getByRole('img',{name:'Изображение публикации'}).waitFor()
   await reader.getByRole('button',{name:'Закрыть редактор'}).click()
   const search=reader.getByRole('searchbox',{name:'Поиск по материалам'})
   const card=reader.getByRole('button',{name:'Открыть пост «Итоги акции»'})
   await search.fill('  РЕДАКЦИЯ ДЛЯ ВК  ')
   await card.waitFor()
   await search.fill('Несуществующий поисковый запрос')
   await card.waitFor({state:'detached'})
   await reader.getByText('Нет идей по выбранным условиям').waitFor()
   await search.fill('')
   await card.waitFor()
   const posts=await (await reader.request.get(url+'/api/posts')).json()
   const idea=posts.find(p=>p.title==='Итоги акции')
   assert.equal(idea.imageAssetId,post.imageAssetId)
   assert.equal(posts.find(item=>item.id===post.id).imageAssetId,idea.imageAssetId)
   assert.equal(idea.versions.vk,'Ручная редакция для ВК')
   assert.equal(idea.versions.max,maxText)
   assert.equal(idea.versions.telegram,
     'Итоги акции\nВерсия помощника.\nНовая подпись министерства\n#Вести')
   const calendarMaterial=url+'/api/posts/'+randomUUID()
   const calendarBody={title:'Проверка переноса согласованной версии',organization:'parks',platforms:['telegram'],status:'review',
     date:'2035-03-01',time:'10:15',tag:'Новости',body:'Сохранить текст и время'}
   const sendCalendar=(method,path,data)=>reader.request[method](calendarMaterial+path,{headers:{'x-editor-request':'1'},data})
   assert.equal((await sendCalendar('put','',calendarBody)).status(),200)
   assert.equal((await sendCalendar('post','/workflow',{kind:'approve',revision:1})).status(),200)
   assert.equal((await sendCalendar('post','/deliveries',{channel:'parks-telegram',revision:1})).status(),200)
   const changeDate={date:'2035-03-08',revision:1}
   assert.equal((await sendCalendar('put','/calendar-date',changeDate)).status(),409)
   await reader.goto(url)
   await reader.getByLabel('Перейти к дате').fill(calendarBody.date)
   await reader.getByRole('button',{name:'Открыть пост «'+calendarBody.title+'»',exact:true}).waitFor()
   await reader.getByRole('button',{name:'Перенести публикацию',exact:true}).click()
   const moveDialog=reader.getByRole('dialog',{name:'Перенос публикации'})
   await moveDialog.getByLabel('Материал',{exact:true}).selectOption(calendarMaterial.split('/').at(-1))
   await moveDialog.getByLabel('Новая дата').fill(changeDate.date)
   reader.once('dialog',popup=>popup.dismiss())
   await moveDialog.getByRole('button',{name:'Сохранить перенос'}).press('Enter')
   assert.equal((await (await reader.request.get(calendarMaterial)).json()).status,'ready')
   reader.once('dialog',popup=>popup.accept())
   await moveDialog.getByRole('button',{name:'Сохранить перенос'}).press('Enter')
   await moveDialog.waitFor({state:'hidden'})
   const movedPost=await (await reader.request.get(calendarMaterial)).json()
   assert.deepEqual([movedPost.date,movedPost.status,movedPost.time,movedPost.body],['2035-03-08','draft','10:15',calendarBody.body])
   assert.equal((await sendCalendar('put','/calendar-date',{...changeDate,returnToDraft:true})).status(),409)
   const [obsolete]=await (await reader.request.get(calendarMaterial+'/deliveries')).json()
   assert.equal(obsolete.cancel_reason,'version_changed')
   assert.equal((await (await reader.request.get(calendarMaterial+'/approvals/1')).json()).date,'2035-03-01')
   await reader.getByLabel('Перейти к дате').fill(movedPost.date)
   await reader.getByRole('button',{name:'Открыть пост «'+movedPost.title+'»',exact:true}).waitFor()
   await reader.getByRole('button',{name:'Перенести публикацию',exact:true}).click()
   await moveDialog.getByLabel('Материал',{exact:true}).selectOption(movedPost.id)
   await moveDialog.getByLabel('Новая дата').fill('2035-03-15')
   const parallelBody='Правка второго сотрудника'
   assert.equal((await sendCalendar('put','',{...movedPost,body:parallelBody})).status(),200)
   const saveMove=moveDialog.getByRole('button',{name:'Сохранить перенос'})
   await saveMove.click()
   await moveDialog.getByRole('button',{name:'Использовать обновлённую версию'}).waitFor()
   assert.equal(await saveMove.isDisabled(),true)
   await moveDialog.getByRole('button',{name:'Использовать обновлённую версию'}).click()
   await saveMove.click()
   await moveDialog.waitFor({state:'hidden'})
   const retriedPost=await (await reader.request.get(calendarMaterial)).json()
   assert.deepEqual([retriedPost.date,retriedPost.body],['2035-03-15',parallelBody])
   const resubmit=await sendCalendar('put','',{...retriedPost,status:'review'})
   const nextRevision=(await resubmit.json()).revision
   for(const action of [{kind:'approve'},{kind:'confirm',channel:'parks-telegram'}])
     assert.equal((await sendCalendar('post','/workflow',{...action,revision:nextRevision})).status(),200)
   assert.equal((await sendCalendar('put','/calendar-date',{date:'',revision:nextRevision,returnToDraft:true})).status(),409)
   await verifySeriesWeek(reader,url)
   await verifyChannelFiles(reader,url,secret,Buffer.from(testPng,'base64'),fileRoot)
   await verifyDeliveries(reader,url)
   await verifyTelegram(reader,url,secret)
   await verifyTelegramPhoto(reader,url,secret,fileRoot,Buffer.from(testPng,'base64'))
 } finally {await another.close()}
 const ownerTab=await context.newPage()
 await ownerTab.goto(url+'/#settings')
 await ownerTab.getByText('Добавить организацию',{exact:true}).click()
 await ownerTab.getByLabel('Название новой организации').fill('Новая редакция')
 const created=ownerTab.waitForResponse(r=>r.url()===url+'/api/organizations' && r.request().method()==='POST')
 await ownerTab.getByRole('button',{name:'Создать организацию'}).click()
 const organizationResponse=await created
 assert.equal(organizationResponse.status(),200)
 const added=(await organizationResponse.json()).organization
 const addedSettings=ownerTab.getByRole('region',{name:'Новая редакция',exact:true})
 await addedSettings.getByLabel('Дополнительная площадка').selectOption('youtube')
 await addedSettings.getByRole('button',{name:'Добавить площадку'}).click()
 await addedSettings.getByText('Добавлена площадка YouTube').waitFor()
 await ownerTab.reload()
 assert.equal(await ownerTab.locator('.org-select').inputValue(),added.id)
 const expanded=await (await ownerTab.request.get(url+'/api/workspace')).json()
 assert.deepEqual(expanded.channels.filter(c=>c.org_id===added.id).map(c=>c.platform).sort(),['max','telegram','vk','youtube'])
 await ownerTab.setViewportSize({width:360,height:740})
 await ownerTab.getByRole('link',{name:'Календарь',exact:true}).click()
 await ownerTab.locator('.calendar-toolbar').waitFor()
 assert.equal(await ownerTab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Календарь вышел за пределы экрана')
 const weekScroll=ownerTab.locator('.calendar-scroll')
 assert.ok(await weekScroll.evaluate(el=>{el.scrollLeft=el.scrollWidth;return el.scrollLeft>0}))
 await ownerTab.getByRole('button',{name:'Новый пост',exact:true}).click()
 const personal=ownerTab.getByRole('dialog')
 assert.equal(await personal.getByRole('combobox',{name:/^Организация/}).inputValue(),added.id)
 const overflow=await personal.evaluate(dialog=>{
   if(dialog.scrollWidth<=dialog.clientWidth+1)return []
   const nodes=[...dialog.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>dialog.getBoundingClientRect().right)
     .map(el=>el.tagName+' '+el.className+' '+el.textContent.trim().slice(0,40)).slice(-12)
   return [dialog.scrollWidth+' > '+dialog.clientWidth,...nodes]
 })
 assert.deepEqual(overflow,[],'Элементы за границей мобильного редактора: '+overflow.join(', '))
 await personal.getByLabel('Заголовок',{exact:true}).fill('Публикация новой организации')
 await personal.getByRole('button',{name:'Закрыть редактор'}).click()
 await personal.waitFor({state:'hidden'})
 const savedPersonal=(await (await ownerTab.request.get(url+'/api/posts')).json()).find(p=>p.title==='Публикация новой организации')
 assert.equal(savedPersonal.organization,added.id)
 const reportBase=url+'/api/analytics/statistics?start=2031-01-01&end=2031-01-31&organization='+added.id+'&view='
 const audienceReport=await (await ownerTab.request.get(reportBase+'groups')).json()
 assert.ok(audienceReport.audience.length>0)
 assert.ok(audienceReport.audience.every(c=>c.organization_name===added.name))
 const reportCsv=await (await ownerTab.request.get(reportBase+'summary-csv&platform=instagram')).text()
 assert.ok(reportCsv.includes(added.name))
 assert.ok(!reportCsv.includes('Все доступные учреждения'))
 await ownerTab.getByRole('button',{name:'Открыть пост «Публикация новой организации»',exact:true}).click()
 await personal.getByRole('button',{name:'Отметить готовым к размещению'}).click()
 await personal.getByRole('button',{name:'Подтвердить ручное размещение · Telegram'}).waitFor()
 const personalPath=url+'/api/posts/'+savedPersonal.id
 const prepared=await (await ownerTab.request.get(personalPath)).json()
 assert.equal(prepared.status,'ready')
 assert.equal(prepared.revision,savedPersonal.revision)
 assert.equal((await ownerTab.request.get(personalPath+'/approvals/'+prepared.revision)).status(),200)
 assert.deepEqual(await (await ownerTab.request.get(personalPath+'/deliveries')).json(),[])
 await personal.getByRole('button',{name:'Закрыть редактор'}).click()
 const {channelConnections}=await import('../server/channel-connections.mjs')
 const connectionsDb=new Client({host:'127.0.0.1',port:55439,user:'postgres',password:secret,database:'postgres'})
 await connectionsDb.connect()
 try{
   const reportId=randomUUID(),target='22222',channel=added.id+'-vk'
   await connectionsDb.query('UPDATE channels SET external_id=$1 WHERE id=$2',[target,channel])
   await connectionsDb.query("UPDATE delivery_worker_presence SET seen_at=now()-interval '2 minutes'")
   const reported=async()=>(await (await ownerTab.request.get(url+'/api/organizations/'+added.id+'/delivery-connections')).json()).find(c=>c.id===channel).state
   assert.equal(await reported(),'unknown')
   await connectionsDb.query('INSERT INTO delivery_worker_presence(worker_id,connections) VALUES($1,$2)',[reportId,JSON.stringify([{channel,target:'33333'}])])
   assert.equal(await reported(),'manual')
   await connectionsDb.query('UPDATE delivery_worker_presence SET connections=$1 WHERE worker_id=$2',[JSON.stringify([{channel,target}]),reportId])
   assert.equal(await reported(),'configured')
   const suffix=added.id.toUpperCase(),env={VK_TARGET_PARKS:'11',VK_TOKEN_PARKS:'fixture-a',
     ['VK_TARGET_'+suffix]:'22',['VK_TOKEN_'+suffix]:'fixture-b',['STATISTICS_VK_ENABLED_'+suffix]:'true'}
   const config={channel:added.id+'-vk',target:'22',token:'fixture-b'}
   assert.deepEqual(await channelConnections(connectionsDb,'vk',env,'statistics'),[config])
   const available=await channelConnections(connectionsDb,'vk',env,'delivery')
   assert.equal(available.length,2)
   assert.deepEqual(available.find(c=>c.channel===added.id+'-vk'),config)
   delete env['VK_TOKEN_'+suffix]
   assert.equal((await channelConnections(connectionsDb,'vk',env,'delivery')).some(c=>c.channel===config.channel),false)
 }finally{await connectionsDb.end()}
 await ownerTab.getByRole('link',{name:'Обзор',exact:true}).click()
 await ownerTab.getByRole('main').getByText(added.name,{exact:false}).first().waitFor()
 await ownerTab.locator('.org-select').selectOption('all')
 await ownerTab.reload()
 assert.equal(await ownerTab.locator('.org-select').inputValue(),'all')
 const bulkArchive=url+'/api/organizations/'+added.id+'/archive/import-jobs'
 const imported=Array.from({length:10000},(_,i)=>({externalId:String(i),url:'https://example.org/posts/'+i,
   text:'Archive fixture '+i,publishedAt:'2026-12-01T10:00:00+03:00'}))
 await ownerTab.locator('.org-select').selectOption(added.id)
 await ownerTab.goto(url+'/#settings')
 await addedSettings.getByText('Архив публикаций',{exact:true}).click()
 await addedSettings.getByText('Импортировать архив из файла',{exact:true}).click()
 const channelInput=addedSettings.getByLabel('Канал импорта')
 const fileInput=addedSettings.getByLabel('Файл архива')
 await channelInput.selectOption(added.id+'-vk')
 const archiveFile={name:'archive.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))}
 const {openQueue}=await import('../server/queue.mjs')
 const {registerArchiveImportWorker}=await import('../server/archive-imports.mjs')
 const {testDatabasePool}=await import('./test-database-pool.mjs')
 const {pool:archivePool,closePool:closeArchivePool}=testDatabasePool({connectionString:restoreUrl})
 const importIds=new Set()
 const started=Date.now()
 try{
   const archiveQueue=await openQueue(restoreUrl)
   try{
     await registerArchiveImportWorker(archiveQueue,archivePool)
     for(const expected of [{added:10000,duplicates:0},{added:0,duplicates:10000}]){
       await fileInput.setInputFiles(archiveFile)
       const received=ownerTab.waitForResponse(response=>response.url()===bulkArchive && response.request().method()==='POST')
       await addedSettings.getByRole('button',{name:'Импортировать публикации'}).click()
       const reply=await received
       assert.equal(reply.status(),202)
       const accepted=await reply.json()
       assert.equal(accepted.total,imported.length)
       assert.equal(accepted.channel_id,added.id+'-vk')
       assert.ok(!importIds.has(accepted.id))
       importIds.add(accepted.id)
       // Wake the registered worker immediately instead of waiting for the minute schedule.
       await archiveQueue.send('archive-import',{})
       const counts='Добавлено: '+expected.added+'. Уже в архиве: '+expected.duplicates+'.'
       const jobRow=addedSettings.getByRole('region',{name:'Фоновые импорты архива'}).getByRole('listitem')
         .filter({has:ownerTab.getByText(counts,{exact:true})})
       await jobRow.getByText('Завершено · обработано 10000 из 10000',{exact:true}).waitFor({timeout:120000})
       const list=await ownerTab.request.get(bulkArchive)
       assert.equal(list.status(),200)
       const final=(await list.json()).find(job=>job.id===accepted.id)
       assert.ok(final)
       assert.deepEqual([final.state,final.processed,final.added,final.duplicates],['done',imported.length,expected.added,expected.duplicates])
       assert.equal(await channelInput.inputValue(),added.id+'-vk')
       assert.equal(await fileInput.inputValue(),'')
     }
     const {rows:stored}=await archivePool.query(`SELECT external_id,source_url,original_text,published_at FROM publication_archive
       WHERE channel_id=$1 AND external_id=ANY($2::text[]) ORDER BY external_id::integer`,[added.id+'-vk',imported.map(row=>row.externalId)])
     assert.deepEqual(stored.map(row=>[row.external_id,row.source_url,row.original_text,row.published_at.toISOString()]),
       imported.map(row=>[row.externalId,row.url,row.text,new Date(row.publishedAt).toISOString()]))
   }finally{await archiveQueue.stop()}
 }finally{await closeArchivePool()}
 console.log('PASS: queued browser archive import and replay, 10000 entries in '+(Date.now()-started)+' ms')
 const scaleOrgs=new Map()
 const scalePlatforms=['max','telegram','vk']
 for(let index=1;index<=20;index++){
   const id=randomUUID(),name='Scale fixture '+index
   const response=await ownerTab.request.post(url+'/api/organizations',{
     headers:{'x-editor-request':'1'},data:{id,name,platforms:scalePlatforms}
   })
   assert.equal(response.status(),200)
   scaleOrgs.set(id,name)
 }
 const scaled=await (await ownerTab.request.get(url+'/api/workspace')).json()
 const scaleChannels=scaled.channels.filter(channel=>scaleOrgs.has(channel.org_id))
 assert.equal(scaleChannels.length,60)
 await ownerTab.reload()
 const picker=ownerTab.locator('.org-select')
 for(const [id,name] of scaleOrgs){
   assert.equal(await picker.locator('option').filter({hasText:new RegExp('^'+name+'$')}).getAttribute('value'),id)
   assert.deepEqual(scaleChannels.filter(channel=>channel.org_id===id).map(channel=>channel.platform).sort(),scalePlatforms)
 }
 const lastId=[...scaleOrgs.keys()].at(-1)
 await picker.selectOption(lastId)
 await ownerTab.reload()
 assert.equal(await picker.inputValue(),lastId)
 if(process.env.MEASURE_OWNER_LOAD==='1'){
   // Measure the seeded instance through the authenticated owner entry points.
   const routes=['/workspace','/posts','/operations/overview?organization=all&section=week']
   for(const route of routes){
     const durations=[]
     for(let i=0;i<20;i++){
       const start=performance.now()
       const response=await ownerTab.request.get(url+'/api'+route)
       assert.equal(response.status(),200)
       await response.body()
       durations.push(performance.now()-start)
       await response.dispose()
     }
     durations.sort((a,b)=>a-b)
     console.log('MEASURE GET '+route+' p95='+Math.round(durations[18])+' ms (20 reads)')
   }
   await picker.selectOption('all')
   const start=performance.now()
   await ownerTab.goto(url+'/#calendar')
   await ownerTab.locator('.calendar-toolbar').waitFor()
   console.log('MEASURE owner calendar ready='+Math.round(performance.now()-start)+' ms')
 }
 await verifyMobileUploads(ownerTab,url,Buffer.from(testPng,'base64'),{databaseUrl:restoreUrl,fileRoot})
 console.log('PASS: one owner, 20 additional organizations, 60 channels and persistent selection')
 console.log('PASS: PostgreSQL, bootstrap, browser login, channels, draft persistence, conflict, revoked session')
} finally {
 await browser?.close();await stopServer()
 await restoredCluster?.stop()
 if(!originalStopped) await pg.stop()
 if(dirname(resolve(dir))===resolve(tmpdir()) && basename(dir).startsWith('planner-integration-'))
   await rm(dir,{recursive:true,force:true,maxRetries:4})
}












