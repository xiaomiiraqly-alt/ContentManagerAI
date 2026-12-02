import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {launchTestBrowser} from './test-browser.mjs'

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
    assert.equal(await first.locator('[data-workspace-target=batches] > details').evaluate(el=>el.open),false)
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
