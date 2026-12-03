import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from '@playwright/test'

const organizations=['parks','ministry'].map((id,i)=>({
  id, role:'admin', revision:1,
  name:i?'Тестовая организация охраняемых природных территорий':'Тестовый природный парк'
}))
const channels=organizations.map(org=>({id:org.id+'-tg',org_id:org.id,platform:'telegram',revision:1}))
const material={id:'fixture',organization:'parks',platforms:['telegram'],status:'draft',revision:1,
  title:'Учёт зимующих птиц на территории природного парка',body:'В декабре пройдёт учёт птиц.',date:'',tag:'Природа'}

function responseFor(url,screen){
  const path=url.pathname
  if(path==='/api/setup')return {required:screen==='#setup'}
  if(path==='/api/workspace')return {user:{id:'fixture'},organizations:screen==='#access'?[]:organizations,channels,rubrics:[],templates:[]}
  if(path==='/api/ai/providers')return {freeOnly:true,providers:[]}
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
  const routes=new Set(['#setup','#login','#access','#editor','#search','#search/document','#overview/overdue','#overview/review',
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
        const calendar=page.getByRole('region',{name:/\d/}).filter({has:page.locator('.calendar-grid')})
        await page.locator('.calendar-grid.week .day-posts .post').first().waitFor()
        assert.ok((await calendar.boundingBox()).y<300, 'Календарь должен быть виден до служебных инструментов')
        const filters=page.getByRole('button',{name:'Фильтры',exact:true})
        await filters.click()
        await page.getByLabel('Фильтр по статусу').selectOption('draft')
        await page.getByRole('button',{name:'Сбросить фильтры'}).click()
        await filters.click()
        if(width<=390){
          await page.getByRole('navigation',{name:'Перейти к дню недели'}).getByRole('button').first().click()
          assert.equal(await page.locator('.calendar-scroll').evaluate(el=>el.scrollLeft),0)
        }
      }
      if(screen==='#calendar/matrix')await page.getByRole('table').waitFor()
      if(screen==='#calendar/series')await page.getByText('Новая регулярная серия',{exact:true}).waitFor()
      if(screen.startsWith('#analytics'))await page.getByRole('region',{name:'Тепловая карта по дням недели и часам'}).waitFor()
      if(screen.startsWith('#settings/') && !['#settings/delivery','#settings/ai-models'].includes(screen)){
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
