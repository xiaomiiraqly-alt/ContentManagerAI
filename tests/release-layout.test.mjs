import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from '@playwright/test'

const organizations=['parks','ministry'].map((id,i)=>({
  id, role:'admin', isOwner:true, revision:1,
  name:i?'Тестовая организация охраняемых природных территорий':'Тестовый природный парк'
}))
const channels=organizations.map(org=>({id:org.id+'-tg',org_id:org.id,platform:'telegram',revision:1}))
const material={id:'fixture',organization:'parks',platforms:['telegram'],status:'draft',revision:1,
  title:'Учёт зимующих птиц на территории природного парка',body:'В декабре пройдёт учёт птиц.',date:'',tag:'Природа'}

function responseFor(url,screen){
  const path=url.pathname
  if(path==='/api/setup')return {required:screen==='#setup'}
  if(path==='/api/workspace')return {user:{id:'fixture'},canManageAiCatalog:screen!=='#access',isWorkspaceOwner:screen!=='#access',organizations:screen==='#access'?[]:organizations,channels,rubrics:[],templates:[]}
  if(path==='/api/ai/providers')return {freeOnly:true,providers:[]}
  if(path==='/api/connections/publication-channels')return channels.map((c,i)=>({...c,organization:organizations[i].name,network:'telegram',target:'-10012345678',configured:true,matched:true}))
  if(path==='/api/connections/telegram')return {target:'https://planner.test/api/intake-bots/telegram',accounts:[{alias:'telegram',revision:1,configured:true,webhookUrl:''}]}
  if(path.endsWith('/members'))return [{id:'member',login:'Редактор отдела особо охраняемых природных территорий',role:'editor',canManageRole:true,canManageAccount:true}]
  if(path.endsWith('/ai-channel-routes'))return {channels:[],providers:[],assignments:[]}
  if(path==='/api/posts/window'){
    const scope=url.searchParams.get('scope')
    const planned={...material,id:'post-calendar',title:'Итоги полевого учёта',tag:'Наблюдения',
    date:new Date().toISOString().slice(0,10),status:'published'}
    return {items:scope==='bank'?[material]:scope==='calendar'?[planned]:[material,planned],next:null}
  }
  if(path==='/api/analytics/placements')return {materials:1,revisions:1,placements:1,cells:[{day:1,hour:9,count:1}]}
  if(path==='/api/analytics/statistics')return {rows:[],cells:[],hasMore:false}
  if(path==='/api/operations/overview')return {counts:{working:1},rows:[],organizationStats:[]}
  if(path.endsWith('/matrix'))return {revision:1,groups:[{name:'Природа',tags:['Природа'],target:50,min:0,tolerance:5}],counts:[]}
  if(path.endsWith('/knowledge-documents'))return {documents:[],assets:[]}
  if(path.endsWith('/weekly-series/preview'))return [{id:'series',date:'2026-12-01',title:material.title,platforms:['telegram']}]
  if(/weekly-series$|planning-reserves$|planning-batches$|task-assignees$|revision-tasks$/.test(path))return []
}

test('рабочие разделы помещаются в окно при длинных названиях организаций',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  let screen=''
  const problems=[]
  page.on('pageerror',error=>problems.push([screen,error.message]))
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='https://planner.test')return route.abort()
    if(url.pathname.startsWith('/api/')){
      const data=responseFor(url,screen)
      const status=screen==='#login' && url.pathname==='/api/workspace'?401:data===undefined?503:200
      return route.fulfill({status,json:data??{error:'Источник недоступен в тестовом окружении'}})
    }
    const asset=url.pathname==='/'?'/index.html':url.pathname
    return route.fulfill({path:fileURLToPath(new URL('../dist'+asset,import.meta.url))})
  })
  const menu=await readFile(new URL('../src/WorkspaceMenu.jsx',import.meta.url),'utf8')
  const routes=new Set(['#setup','#login','#access','#editor','#sections','#search','#search/document','#overview/overdue','#overview/review',
    '#intake/chats','#templates/history','#templates/structures','#jobs/automation','#jobs/journal','#notifications/tasks','#notifications/facts','#settings/connections/telegram','#settings/connections/channels',
    '#settings/create','#settings/name/parks','#settings/organization/parks','#settings/channel/parks-tg','#settings/add-channel/parks','#knowledge/add/parks','#knowledge/references/parks',
    ...Array.from(menu.matchAll(/'(#[-a-z/]+)'/g),match=>match[1])])
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:850})
    for(screen of routes){
      await page.goto('https://planner.test/?section='+screen.slice(1)+(screen==='#editor'?'#calendar':screen))
      if(['#setup','#login'].includes(screen))await page.locator('form').waitFor()
      else if(screen==='#access')await page.getByRole('button',{name:'Обновить доступ'}).waitFor()
      else await page.locator('.topbar').waitFor()
      if(screen==='#editor')await page.getByRole('button',{name:'Новый пост',exact:true}).click()
      if(screen==='#calendar'){
        await page.getByRole('button',{name:'Неделя',exact:true}).click()
        await page.getByRole('button',{name:'Сегодня',exact:true}).click()
        const calendar=page.getByRole('region',{name:/\d/}).filter({has:page.locator('.calendar-grid')})
        await page.locator('.calendar-grid.week .day-posts .post:visible').first().waitFor()
        assert.ok((await calendar.boundingBox()).y<300, 'Календарь должен быть виден до служебных инструментов')
        const filters=page.getByRole('button',{name:'Фильтры',exact:true})
        await filters.click()
        await page.getByLabel('Фильтр по статусу').selectOption('draft')
        await page.getByRole('button',{name:'Сбросить фильтры'}).click()
        await filters.click()
        if(width<=390){
          const day=page.getByRole('navigation',{name:'Перейти к дню недели'}).getByRole('button').first()
          await day.click()
          assert.equal(await day.getAttribute('aria-pressed'),'true')
          assert.equal(await page.locator('.calendar-grid.week .day:visible').count(),1)
          assert.equal(await page.locator('.calendar-scroll').evaluate(el=>el.scrollLeft),0)
        }
      }
      if(screen==='#calendar/matrix')await page.getByRole('table').waitFor()
      if(screen==='#calendar/series')await page.getByText('Новая регулярная серия',{exact:true}).waitFor()
      if(screen==='#analytics')await page.getByRole('region',{name:'Тепловая карта по дням недели и часам'}).waitFor()
      if(screen==='#analytics/reports')await page.getByRole('heading',{name:'Отчёты',exact:true}).waitFor()
      if(['#settings/monitoring','#settings/rubrics','#settings/processes','#settings/batches','#settings/planning','#settings/staff','#settings/ai'].includes(screen)){
        const picker=page.getByRole('region',{name:'Выбор организации'})
        await picker.getByRole('button',{name:organizations[1].name}).click()
      }
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))})
      const dimensions=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth])
      if(dimensions[1]>width+1){
        const elements=await page.evaluate(()=>[...document.querySelectorAll('main *')].filter(el=>{
          if(el.getBoundingClientRect().right<=innerWidth+1 || !el.getClientRects().length)return false
          for(let parent=el.parentElement;parent && parent.tagName!=='MAIN';parent=parent.parentElement){
            if(['auto','scroll','hidden','clip'].includes(getComputedStyle(parent).overflowX))return false
          }
          return true
        }).slice(0,6).map(el=>[el.tagName,el.className,el.textContent.trim().slice(0,30)]))
        problems.push([screen,...dimensions,elements])
      }
    }
  }
  t.diagnostic(routes.size+' состояний × 4 ширины')
  assert.deepEqual(problems,[])
})

test('план на сегодня, прямая ссылка на пост и возврат с незавершённым черновиком',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:844}})
  page.setDefaultTimeout(5000)
  const saved={...material,id:'post-calendar',title:'Итоги полевого учёта'}
  await page.route('https://planner.test/**',async route=>{
    const url=new URL(route.request().url())
    if(!url.pathname.startsWith('/api/'))return route.fulfill({path:fileURLToPath(new URL('../dist'+(url.pathname==='/'?'/index.html':url.pathname),import.meta.url))})
    const data=url.pathname==='/api/posts/post-calendar'?saved:responseFor(url,'#calendar')
    return route.fulfill({status:data===undefined?503:200,json:data??{error:'Недоступно в тесте'}})
  })
  await page.goto('https://planner.test/')
  await page.locator('.calendar-grid.day .post').first().click()
  const editor=page.locator('.post-editor')
  await editor.getByRole('heading').first().waitFor()
  assert.equal(new URL(page.url()).hash,'#post/post-calendar')
  assert.equal(await page.locator('dialog[open]').count(),0)
  await page.reload()
  assert.equal(await editor.getByLabel('Заголовок',{exact:true}).inputValue(),saved.title)
  await editor.getByRole('button',{name:'Закрыть редактор'}).click()
  await editor.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Новый пост',exact:true}).click()
  await editor.getByLabel('Текст поста',{exact:true}).fill('Наблюдения без заголовка')
  await page.goBack()
  await editor.getByRole('button',{name:'Закрыть без сохранения'}).waitFor()
  assert.equal(new URL(page.url()).hash,'#post/new')
  assert.equal(await editor.getByLabel('Текст поста',{exact:true}).inputValue(),'Наблюдения без заголовка')
  await editor.getByRole('button',{name:'Закрыть без сохранения'}).click()
  await editor.waitFor({state:'hidden'})
  await page.locator('.calendar-grid.day').waitFor()
  await page.getByRole('link',{name:'Все разделы',exact:true}).click()
  await page.getByLabel('Найти раздел').fill('макетнесуществующий')
  await page.getByRole('button',{name:'Показать все разделы'}).click()
  await page.getByLabel('Найти раздел').fill('рубрики')
  await page.getByRole('main').getByRole('link',{name:'Рубрики',exact:true}).click()
  await page.getByRole('heading',{name:'Рубрики',exact:true}).first().waitFor()
})
