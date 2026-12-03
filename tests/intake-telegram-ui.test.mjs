import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {launchTestBrowser} from './test-browser.mjs'

test('подключение чата Telegram и выбор темы во входящих на телефоне и компьютере',async()=>{
  const browser=await launchTestBrowser()
  try{
    for(const width of [390,1440]){
      const page=await browser.newPage({viewport:{width,height:860}}),problems=[],writes=[]
      page.on('pageerror',error=>problems.push(error.message))
      const org={id:'parks',name:'Парк',role:'admin',isOwner:true},rows=[]
      await page.route('https://planner.test/**',async route=>{
        const url=new URL(route.request().url()),path=url.pathname
        if(!path.startsWith('/api/'))return route.fulfill({path:fileURLToPath(new URL('../dist'+(path==='/'?'/index.html':path),import.meta.url))})
        let json=[]
        if(path==='/api/setup')json={required:false}
        if(path==='/api/workspace')json={user:{id:'owner'},isWorkspaceOwner:true,organizations:[org],channels:[],rubrics:[],templates:[]}
        if(path.endsWith('/intake-bot-settings')){
          if(route.request().method()==='PUT'){
            const body=route.request().postDataJSON()
            writes.push(body)
            rows.push({provider:'telegram',chat_id:body.chat,credential:body.credential,enabled:true,configured:true,revision:1})
          }
          json={rows,aliases:['personal']}
        }
        if(path.endsWith('/intake-tracking')){
          const item={id:'test',title:'Сбор волонтёров',status:'new',origin:{provider:'telegram'},category:'announcement',sortingState:'done'}
          json={rows:['all','announcement'].includes(url.searchParams.get('category'))?[item]:[],people:[]}
        }
        return route.fulfill({json})
      })
      await page.goto('https://planner.test/#intake/chats')
      const bot=page.getByRole('region',{name:'Telegram-бот'})
      await bot.getByText('Пока нет подключённых чатов.').waitFor()
      await bot.getByLabel('ID чата Telegram').fill('-10012345')
      await bot.getByRole('button',{name:'Подключить чат'}).click()
      await bot.getByText('Приём из чата включён.').waitFor()
      assert.deepEqual(writes,[{provider:'telegram',chat:'-10012345',credential:'personal',enabled:true,revision:0}])
      assert.equal(await bot.getByText('MAX',{exact:true}).count(),0)
      await bot.getByRole('link',{name:'Открыть входящие материалы'}).click()
      await page.getByLabel('Тема по оценке ИИ').selectOption('question')
      await page.getByText('Входящих по этому запросу нет.').waitFor()
      await page.getByLabel('Тема по оценке ИИ').selectOption('announcement')
      await page.getByRole('button',{name:/Сбор волонтёров.*Предстоящие события/}).click()
      await page.getByRole('region',{name:'Сортировка ИИ'}).getByText('Предстоящие события').waitFor()
      assert.deepEqual(problems,[])
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
      await page.close()
    }
  }finally{await browser.close()}
})
