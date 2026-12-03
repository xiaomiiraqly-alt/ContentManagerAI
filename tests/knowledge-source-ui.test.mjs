import {editorStep,editorTools} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build,normalizePath} from 'vite'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'

// Mount the actual editor. Search, save and AI replies are isolated from production.
test('Редактор сохраняет точную цитату из базы знаний и использует её в локальной рецензии',async()=>{
  const entry=normalizePath(resolve('src/knowledge-source-fixture.jsx'))
  const bundle=await build({configFile:false,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},plugins:[{
    name:'knowledge-source-fixture',resolveId(id){if(normalizePath(id).endsWith('knowledge-source-fixture.jsx'))return entry},
    load(id){if(id===entry)return `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import Editor from './Editor.jsx'
      const organizations=['parks','ministry'].map(id=>({id,name:id,role:'editor'}))
      const workspace={user:{login:'test'},organizations,channels:organizations.map(o=>({org_id:o.id,platform:'telegram'})),templates:[],rubrics:[]}
      const source={id:'a68c77bd-f91f-4aca-abed-8a5ee6a827be',url:'https://example.org',excerpt:'Ручная цитата',date:'2025-01-03'}
      const post={organization:'parks',title:'Материал',body:'Текст',status:'draft',platforms:['telegram'],date:'',time:'',tag:'Новости',sources:[source]}
      createRoot(document.querySelector('main')).render(React.createElement(Editor,{workspace,post,materials:[],
        onSave:async draft=>{window.saved=draft;return {revision:1}},onClose:()=>{},onDelete:()=>{}}))
    `},
  }],build:{write:false,lib:{entry,name:'EditorFixture',formats:['iife']}}})
  const script=bundle[0].output.find(item=>item.type==='chunk').code
  const browser=await launchTestBrowser()
  try{
    const page=await browser.newPage()
    page.setDefaultTimeout(7500)
    await page.clock.setFixedTime(new Date('2026-03-08T22:30:00Z'))
    const origin='http://127.0.0.1:39101',requests=[],unexpected=[]
    const row={documentId:'dcf322f4-4d19-4bb1-bd27-1fa53b68c943',title:'Справочник',revision:4,page:2,format:'pdf',snippet:'Повторный учёт проводился в мае.'}
    let current=true
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname
      if(url.origin!==origin){unexpected.push(req.url());return route.abort()}
      if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main><script src="/fixture.js"></script>'})
      if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
      if(path==='/favicon.ico')return route.fulfill({status:204})
      if(path==='/api/organizations/parks/editorial-catalog')return route.fulfill({json:{settings:[],structures:[]}})
      if(path==='/api/organizations/parks/knowledge-search'){
        requests.push(req.postDataJSON());return route.fulfill({json:{rows:[row]}})
      }
      if(req.method()==='HEAD' && path==='/api/organizations/parks/knowledge-documents/'+row.documentId+'/revisions/4/pages/2')
        return route.fulfill({status:current?200:404})
      if(path==='/api/editor-ai'){
        requests.push(req.postDataJSON());return route.fulfill({json:{findings:[]}})
      }
      unexpected.push(path);return route.abort()
    })
    await page.goto(origin)
    const dialog=page.locator('.post-editor')
    await editorStep(page,'Материалы')
    await dialog.getByText('Источники и расхождения · 1',{exact:true}).click()
    await dialog.getByText('Цитата из базы знаний организации',{exact:true}).click()
    await dialog.getByLabel('Найти фрагмент документа').fill('учёт')
    await dialog.getByRole('button',{name:'Найти фрагмент',exact:true}).click()
    await expect(dialog.getByRole('link',{name:'Справочник · ред. 4 · стр. 2'})).toBeVisible()
    await expect(dialog.getByText('Источники и расхождения · 1',{exact:true})).toBeVisible()
    await dialog.getByRole('button',{name:'Прикрепить цитату'}).click()
    await expect(dialog.getByRole('button',{name:'Цитата прикреплена'})).toBeDisabled()
    await expect(dialog.getByRole('link',{name:/Открыть документ базы знаний/})).toHaveAttribute('href','/api/organizations/parks/knowledge-documents/'+row.documentId+'/revisions/4/pages/2')
    const check=dialog.getByRole('button',{name:'Проверить редакцию документа'})
    await check.click()
    await expect(dialog.getByText('Цитата относится к действующей редакции.')).toBeVisible()
    current=false
    await check.click()
    await expect(dialog.getByText(/Эта редакция недоступна/)).toBeVisible()
    current=true
    const evidence={date:'2026-03-09',excerpt:row.snippet,knowledgeRef:{documentId:row.documentId,revision:4,page:2}}
    await expect.poll(()=>page.evaluate(()=>window.saved?.sources?.length)).toBe(2)
    const sources=await page.evaluate(()=>window.saved.sources)
    assert.equal(sources[0].excerpt,'Ручная цитата')
    assert.deepEqual(sources[1],{id:sources[1].id,url:'/api/organizations/parks/knowledge-documents/'+row.documentId+'/revisions/4/pages/2',...evidence})
    await editorTools(page)
    await dialog.getByRole('group',{name:'Источники для локального ИИ'}).getByLabel(new RegExp(row.snippet)).check()
    await expect(dialog.getByLabel(/Только локальный ИИ/)).toBeDisabled()
    await dialog.getByRole('button',{name:'Получить рецензию'}).click()
    await expect.poll(()=>requests.length).toBe(2)
    assert.deepEqual(requests[0],{q:'учёт',mode:'text'})
    assert.deepEqual(requests[1].evidence,[evidence])
    assert.notEqual(requests[1].allowExternal,true)
    assert.deepEqual(unexpected,[])
  }finally{await browser.close()}
})
