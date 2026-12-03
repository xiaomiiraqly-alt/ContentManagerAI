import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build,normalizePath} from 'vite'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'

// Isolate the actual React component and upload helper. Server replies simulate quarantine,
// indexing and search. All browser requests are intercepted; no provider or scanner is used.
test('База знаний загружает проверенный файл, индексирует редакцию и открывает подходящую часть',async()=>{
  const entry=normalizePath(resolve('src/knowledge-ui-fixture.jsx'))
  const bundle=await build({configFile:false,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},plugins:[{
    name:'knowledge-ui-fixture',
    resolveId(id){if(normalizePath(id).endsWith('knowledge-ui-fixture.jsx'))return entry},
    load(id){if(id===entry)return `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {KnowledgeDocuments} from './KnowledgeDocuments.jsx'
      const organizations=[{id:'parks',name:'ООПТ',role:'editor'},{id:'ministry',name:'Минприроды',role:'viewer'}]
      const root=createRoot(document.querySelector('main'))
      function render(){root.render(React.createElement(KnowledgeDocuments,{organization:'all',organizations,section:location.hash}))}
      window.addEventListener('hashchange',render)
      render()
    `},
  }],build:{write:false,lib:{entry,name:'KnowledgeFixture',formats:['iife']}}})
  const script=bundle[0].output.find(item=>item.type==='chunk').code
  const browser=await launchTestBrowser()
  try{
    const page=await browser.newPage()
    page.setDefaultTimeout(7500)
    const calls=[],unexpected=[],origin='http://127.0.0.1:39101',assetId='asset-1',docId='doc-1'
    let clean=false,indexed=false,busy=false
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname
      if(url.origin!==origin){unexpected.push(req.url());return route.abort()}
      if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main><script src="/fixture.js"></script>'})
      if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
      if(path==='/favicon.ico')return route.fulfill({status:204})
      if(req.method()==='POST')calls.push([path,req.postDataJSON()])
      if(path==='/api/assets')return route.fulfill({json:{id:assetId,state:'quarantine'}})
      if(path==='/api/assets/'+assetId)return route.fulfill({json:{state:clean?'clean':'quarantine'}})
      if(req.method()==='GET' && /^\/api\/organizations\/(parks|ministry)\/knowledge-references$/.test(path))return route.fulfill({json:[]})
      if(path==='/api/organizations/parks/knowledge-documents'){
        if(req.method()==='POST'){indexed=true;return route.fulfill({json:{id:docId,revision:1}})}
        return route.fulfill({json:{documents:indexed?[{id:docId,title:'Отчёт',revision:1,pages:2,format:'xlsx',assetId}]:[],
          assets:clean?[{id:assetId,name:'наблюдения.xlsx'}]:[]}})
      }
      if(path==='/api/organizations/ministry/knowledge-documents')return route.fulfill({json:{documents:[],assets:[]}})
      if(path==='/api/organizations/parks/knowledge-search')return busy?
        route.fulfill({status:429,json:{error:'Очередь локального поиска заполнена'}}):
        route.fulfill({json:{rows:[{documentId:docId,title:'Отчёт',revision:1,page:2,pageLabel:'Лист 2',format:'xlsx',snippet:'Численность птиц',assetId}]}})
      unexpected.push(path);return route.abort()
    })
    await page.goto(origin)
    await page.getByText('Добавить документ или редакцию').click()
    await page.locator('input[type=file]').setInputFiles({name:'наблюдения.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')})
    await expect(page.getByText('наблюдения.xlsx · На проверке')).toBeVisible()
    await expect(page.getByRole('button',{name:'Индексировать документ'})).toBeDisabled()
    clean=true

    await expect(page.getByText('наблюдения.xlsx · Доступен для индексации')).toBeVisible()
    await expect(page.getByLabel('Проверенный файл')).toHaveValue(assetId)
    await expect(page.getByLabel('Название документа')).toHaveValue('наблюдения')
    await page.getByLabel('Название документа').fill('Отчёт')
    await page.getByRole('button',{name:'Индексировать документ'}).click()
    await expect(page.getByText('Документ проиндексирован.')).toBeVisible()
    await page.getByLabel('Поиск по страницам документов').fill('птицы')
    await page.getByLabel('Способ поиска').selectOption('combined')
    const search=page.getByRole('button',{name:'Найти в документах'})
    await search.click()
    await expect(page.getByRole('link',{name:'Отчёт · часть 2 · Лист 2'})).toHaveAttribute('href','/api/organizations/parks/knowledge-documents/doc-1/revisions/1/pages/2')
    assert.deepEqual(calls.map(([path])=>path),['/api/assets','/api/organizations/parks/knowledge-documents','/api/organizations/parks/knowledge-search'])
    assert.equal(calls[0][1].org,'parks')
    assert.deepEqual(calls[1][1],{assetId,title:'Отчёт'})
    assert.deepEqual(calls[2][1],{q:'птицы',mode:'combined'})
    busy=true;await search.click()
    await expect(page.getByRole('alert')).toHaveText('Очередь локального поиска заполнена')
    await page.getByLabel('Организация базы знаний').selectOption('ministry')
    await expect(page.getByText('Проиндексированных документов пока нет.')).toBeVisible()
    await expect(page.getByText('Добавить документ или редакцию')).toHaveCount(0)
    await expect(page.getByLabel('Поиск по страницам документов')).toHaveValue('')
    assert.deepEqual(unexpected,[])
  }finally{await browser.close()}
})
