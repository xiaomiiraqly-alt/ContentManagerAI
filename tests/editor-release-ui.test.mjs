import {editorStep,editorTools} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build,normalizePath} from 'vite'
import {chromium,expect} from '@playwright/test'

test('Проверка версии канала, истории попыток и конфликта шаблона на заполненном материале',async()=>{
  const entry=normalizePath(resolve('src/editor-release-fixture.jsx'))
  const bundle=await build({configFile:false,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},plugins:[{
    name:'release-fixture',
    resolveId(id){if(normalizePath(id).endsWith('editor-release-fixture.jsx'))return entry},
    load(id){if(id===entry)return `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import Editor from './Editor.jsx'
      import {TemplateLibrary} from './TemplateLibrary.jsx'
      const workspace={user:{login:'test'},organizations:[{id:'parks',name:'Тестовый парк',role:'admin'}],
        channels:[{id:'parks-telegram',org_id:'parks',platform:'telegram'}],templates:[],rubrics:[]}
      const post={id:'post-1',revision:4,organization:'parks',status:'ready',title:'Учёт зимующих птиц',tag:'Новости',
        body:'На озере отмечены зимующие птицы.',platforms:['telegram'],versions:{telegram:'Ручная версия сообщения'},
        channelFiles:{telegram:[{id:'file-1',name:'Маршрут наблюдений.pdf',caption:'Карта маршрута'}]},date:'',time:''}
      createRoot(document.querySelector('main')).render(location.hash==='#templates'
        ?<TemplateLibrary workspace={workspace} organization="all" onSaved={()=>{}}/>
        :<Editor workspace={workspace} post={post} materials={[]} onClose={()=>{window.closedEditor=true}}
          onSave={async()=>({revision:5})}/>)
    `},
  }],build:{write:false,lib:{entry,name:'EditorReleaseFixture',formats:['iife']}}})
  const script=bundle[0].output.find(item=>item.type==='chunk').code
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  try{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    page.setDefaultTimeout(5000)
    const mutations=[]
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname
      if(url.origin!=='http://127.0.0.1:39108')throw Error('Неожиданный внешний запрос')
      if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main><script src="/fixture.js"></script>'})
      if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
      if(req.method()!=='GET')mutations.push(path)
      if(path==='/api/posts/post-1/deliveries')return route.fulfill({json:['failed','unknown'].map((state,index)=>({
        id:state,channel_id:'parks-telegram',revision:3+index,state,
      }))})
      if(path==='/api/organizations/parks/template')return route.fulfill({status:409,json:{error:'Конфликт версий'}})
      if(path==='/api/workspace')return route.fulfill({json:{templates:[{
        org_id:'parks',platform:'telegram',scope:'',layout:'Серверная версия {текст}',tag:'',revision:1,
      }]}})
      return route.fulfill({status:503,json:{error:'Тестовый источник недоступен'}})
    })
    await page.goto('http://127.0.0.1:39108')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel('Текст поста',{exact:true})).toHaveValue('На озере отмечены зимующие птицы.')
    await expect(page.getByRole('region',{name:'Ручная публикация'})).toHaveCount(0)
    await editorStep(page,'Публикация')
    await expect(page.getByText('Карта маршрута',{exact:true})).toBeVisible()
    await page.getByText('Очередь доставки',{exact:true}).click()
    const history=page.getByRole('list',{name:'История доставки'})
    await expect(history.getByText('Ошибка отправки')).toBeVisible()
    await expect(history.getByText('Отправка не подтверждена')).toBeVisible()
    await editorTools(page)
    const replace=page.getByRole('button',{name:'Пересобрать для Telegram'})
    await replace.click()
    await expect(page.getByRole('button',{name:'Оставить текущий'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(replace).toBeFocused()
    assert.equal(await page.evaluate(()=>window.closedEditor),undefined)
    await editorStep(page,'Публикация')
    await expect(page.getByText('Ручная версия сообщения',{exact:true})).toBeVisible()
    await editorTools(page)
    await replace.click()
    await page.getByRole('button',{name:'Заменить текст',exact:true}).click()
    await editorStep(page,'Публикация')
    await expect(page.locator('.network-copy')).toContainText('На озере отмечены зимующие птицы.')
    assert.deepEqual(mutations,[])
    await page.goto('http://127.0.0.1:39108/?view=template#templates')
    const layout=page.getByLabel('Макет публикации')
    await layout.fill('Моя редакция {заголовок} {текст}')
    await expect(page.getByRole('region',{name:'Пример публикации'})).toContainText('Моя редакция Зимний учёт птиц')
    await page.getByRole('button',{name:'Сохранить шаблон'}).click()
    await expect(layout).toHaveValue('Моя редакция {заголовок} {текст}')
    await expect(page.getByRole('status')).toContainText('На сервере появилась более новая версия.')
    await expect(page.getByRole('status')).toContainText('Серверная версия {текст}')
  }finally{await browser.close()}
})
