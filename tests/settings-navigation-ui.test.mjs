import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launchTestBrowser} from './test-browser.mjs'

test('канал и оригинал открываются отдельными страницами, список сохраняет поиск при возврате',async()=>{
  const browser=await launchTestBrowser()
  try {
    for(const width of [390,1440]){
      const page=await browser.newPage({viewport:{width,height:850}})
      const org={id:'parks',name:'Дирекция природного парка',role:'admin',revision:1}
      let channel={id:'parks-telegram',org_id:org.id,platform:'telegram',revision:1}
      let asset={id:'90ec0625-5e9d-4000-9f01-4f8697a43bb2',name:'Наблюдения.xlsx',folder:'',tags:[],collections:[],revision:1,state:'clean',origin:'external',bytes:10000}
      const errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.route('https://planner.test/**',async route=>{
        const {pathname}=new URL(route.request().url())
        if(!pathname.startsWith('/api/'))return route.fulfill({path:fileURLToPath(new URL('../dist'+(pathname==='/'?'/index.html':pathname),import.meta.url))})
        let data
        if(pathname==='/api/setup')data={required:false}
        if(pathname==='/api/workspace')data={user:{id:'tester'},organizations:[org],channels:[channel],rubrics:[],templates:[]}
        if(pathname==='/api/posts/window')data={items:[],next:null}
        if(pathname==='/api/channels/'+channel.id){
          channel={...channel,...route.request().postDataJSON(),revision:2}
          data=channel
        }
        if(pathname.endsWith('/media-library'))data={rows:[asset],editable:true,hasMore:false}
        if(pathname.endsWith('/media-library/'+asset.id)){
          if(route.request().method()==='PUT')asset={...asset,...route.request().postDataJSON(),revision:2}
          data=route.request().method()==='PUT'?asset:{asset,editable:true}
        }
        return route.fulfill({json:data??[]})
      })
      await page.goto('https://planner.test/#settings')
      assert.equal(await page.locator('main form').count(),0)
      await page.getByRole('link',{name:new RegExp(org.name)}).click()
      await page.locator('a[href="#settings/channel/parks-telegram"]').click()
      await page.getByLabel('Ссылка на канал').fill('https://example.org/channel')
      await page.getByRole('button',{name:'Сохранить канал'}).click()
      await page.getByText('Сохранено',{exact:true}).waitFor()
      await page.reload()
      assert.equal(await page.getByLabel('Ссылка на канал').inputValue(),'https://example.org/channel')
      await page.getByRole('link',{name:org.name,exact:true}).click()
      await page.getByRole('heading',{name:org.name,exact:true}).waitFor()
      await page.goto('https://planner.test/#media')
      await page.getByLabel('Название файла').fill('Наблюдения')
      await page.getByRole('button',{name:'Найти файлы'}).click()
      await page.getByRole('link',{name:asset.name}).click()
      await page.getByRole('heading',{name:asset.name}).waitFor()
      assert.equal(await page.locator('dialog[open]').count(),0)
      await page.getByLabel('Папка',{exact:true}).fill('Зимний учёт')
      await page.getByRole('button',{name:'Сохранить сведения каталога'}).click()
      await page.getByText('Сведения о файле сохранены.').waitFor()
      assert.equal(await page.getByLabel('Папка',{exact:true}).inputValue(),'Зимний учёт')
      await page.goBack()
      assert.equal(await page.getByLabel('Название файла').inputValue(),'Наблюдения')
      await page.getByRole('link',{name:asset.name}).click()
      await page.reload()
      await page.getByRole('heading',{name:asset.name}).waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await browser.close()}
})

test('выбор организации открывает её незавершённый пакет и повторяет только его ошибочные этапы',async()=>{
  const browser=await launchTestBrowser()
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    const organizations=['Первая организация','Вторая организация'].map((name,index)=>({id:'org'+index,name,role:'admin',revision:1}))
    const errors=[],commands=[]
    page.on('pageerror',error=>errors.push(error.message))
    const batch={id:'one',revision:4,name:'Сводка недели',cancelled:false,items:[
      {runId:'a',title:'Готовая заметка',state:{draft:{status:'done',result:'Черновик готов'}}},
      {runId:'b',title:'Вторая заметка',state:{draft:{status:'failed',error:'Локальная модель недоступна'}}}
    ]}
    await page.route('https://planner.test/**',async route=>{
      const {pathname}=new URL(route.request().url())
      if(!pathname.startsWith('/api/')){
        const path=pathname==='/'?'index.html':pathname.slice(1)
        const body=await readFile(new URL('../dist/'+path,import.meta.url))
        return route.fulfill({body,contentType:path.endsWith('.html')?'text/html':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'font/woff2'})
      }
      if(route.request().method()!=='GET'){
        commands.push([pathname,route.request().postDataJSON()])
        return route.fulfill({json:{}})
      }
      let data
      if(pathname==='/api/setup')data={required:false}
      if(pathname==='/api/workspace')data={user:{id:'tester'},organizations,channels:[],rubrics:[],templates:[]}
      if(pathname==='/api/posts'||pathname.includes('revision-tasks')||pathname.endsWith('/process-batches/inputs'))data=[]
      if(pathname.endsWith('/processes'))data={definitions:[],runs:[]}
      if(pathname.endsWith('/process-batches'))data={hasMore:false,batches:[batch]}
      return route.fulfill({status:data===undefined?503:200,json:data??{error:'Источник недоступен'}})
    })
    await page.goto('https://planner.test/#settings/batches')
    const picker=page.getByRole('region',{name:'Выбор организации'})
    await picker.getByRole('button',{name:organizations[1].name}).click()
    const first=page.getByRole('region',{name:organizations[0].name,exact:true})
    const second=page.getByRole('region',{name:organizations[1].name,exact:true})
    assert.equal(await first.count(),0)
    const summary=second.locator('summary').filter({hasText:'Сводка недели'})
    await summary.click()
    assert.match(await summary.innerText(),/1 из 2 готово/)
    const failures=second.getByRole('region',{name:'Этапы с ошибками'})
    assert.match(await failures.innerText(),/Вторая заметка.*Локальная модель недоступна/)
    const request=page.waitForRequest(req=>req.method()==='POST')
    await failures.getByRole('button',{name:'Повторить этапы с ошибками'}).click()
    await request
    await second.getByText('Этапы с ошибками отправлены на повтор').waitFor()
    assert.deepEqual(commands,[['/api/organizations/org1/process-batches/one',{action:'retry',revision:4}]])
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})

test('общая библиотека ИИ и выбор модели канала используют разные адреса',async()=>{
  const browser=await launchTestBrowser()
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    const organizations=['Первая организация','Вторая организация'].map((name,index)=>({id:'org'+index,name,role:'admin',isOwner:true,revision:1}))
    const provider={id:crypto.randomUUID(),revision:1,name:'Groq Free',kind:'groq',local:false,enabled:true,
      baseUrl:'https://api.groq.com/openai/v1',keyAlias:'GROQ',windowSeconds:86400,requestLimit:40,
      routes:[{operation:'generate',model:'openai/gpt-oss-20b',priority:10,allowExternal:true,freeConfirmed:true}]}
    const writes=[]
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('https://planner.test/**',async route=>{
      const {pathname}=new URL(route.request().url())
      if(!pathname.startsWith('/api/')){
        const path=pathname==='/'?'index.html':pathname.slice(1)
        const body=await readFile(new URL('../dist/'+path,import.meta.url))
        return route.fulfill({body,contentType:path.endsWith('.html')?'text/html':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'font/woff2'})
      }
      if(route.request().method()==='PUT'){
        writes.push([pathname,route.request().postDataJSON()])
        return route.fulfill({json:{}})
      }
      let data
      if(pathname==='/api/setup')data={required:false}
      if(pathname==='/api/workspace')data={user:{id:'tester'},canManageAiCatalog:true,isWorkspaceOwner:true,organizations,channels:[],rubrics:[],templates:[]}
      if(pathname==='/api/posts')data=[]
      if(pathname==='/api/ai/providers')data={freeOnly:true,providers:[provider]}
      if(pathname.endsWith('/ai-channel-routes')){
        const org=pathname.split('/')[3]
        data={channels:[{id:org+'-tg',platform:'telegram',name:'Telegram'}],providers:[provider],assignments:[]}
      }
      return route.fulfill({status:data===undefined?503:200,json:data??{error:'Источник недоступен'}})
    })
    await page.goto('https://planner.test/#settings/ai-models')
    await page.getByRole('heading',{name:'Общий каталог моделей ИИ'}).waitFor()
    await page.getByRole('button',{name:'Настроить Groq Free'}).waitFor()
    assert.equal(await page.getByRole('region',{name:'Выбор организации'}).count(),0)
    await page.getByRole('link',{name:'Назначить модели каналам'}).click()
    await page.getByRole('button',{name:'Вторая организация',exact:true}).click()
    const settings=page.getByRole('region',{name:'Вторая организация',exact:true})
    await settings.getByRole('combobox',{name:/^Модель/}).selectOption({label:'Groq Free · openai/gpt-oss-20b'})
    await settings.getByRole('button',{name:'Сохранить модель канала'}).click()
    await settings.getByText('Настройки канала сохранены.').waitFor()
    assert.deepEqual(writes,[['/api/organizations/org1/ai-channel-routes',{
      channelId:'org1-tg',operation:'generate',providerId:provider.id,model:'openai/gpt-oss-20b'
    }]])
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})
