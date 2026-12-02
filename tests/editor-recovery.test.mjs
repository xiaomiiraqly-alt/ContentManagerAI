import test from 'node:test'
import assert from 'node:assert/strict'
import {readRecovery, recoveryKey, writeRecovery} from '../src/editor-recovery.js'

test('восстановление исходной ревизии в той же вкладке и организации', t => {
  const values = new Map()
  globalThis.sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  t.after(() => { delete globalThis.sessionStorage })
  const workspace = {user:{id:'owner'}, organizations:[{id:'parks',role:'admin'}]}
  const draft = {title:'Тема', body:'Правка', date:'2026-12-01', organization:'parks', platforms:['vk']}
  const existing = {id:'item',revision:4, ...draft, body:'Сохранено'}
  const pending = {id:'item',revision:4,draft}
  assert.equal(writeRecovery('owner',pending),true)
  assert.deepEqual(readRecovery(workspace,[existing]),{...pending, post:existing, conflict:false})
  const changed = {...existing, revision:5}
  assert.deepEqual(readRecovery(workspace,[changed]),{...pending, post:changed, conflict:true})
  assert.equal(readRecovery(workspace,[]).conflict,true)
  assert.equal(readRecovery({...workspace, user:{id:'other'}},[existing]),null)
  assert.equal(readRecovery({...workspace, organizations:[{id:'parks',role:'viewer'}]},[existing]),null)
  assert.equal(readRecovery(workspace,[{...existing, organization:'ministry'}]),null)
  writeRecovery('owner',{id:'new',draft})
  const recoveredNew = readRecovery(workspace,[])
  assert.deepEqual(recoveredNew.draft,draft)
  assert.equal(recoveredNew.conflict,false)
  writeRecovery('owner',null)
  assert.equal(readRecovery(workspace,[]),null)
  values.set(recoveryKey('owner'),'{')
  assert.equal(readRecovery(workspace,[]),null)
})

test('после потери ответа привязка к своей записи сохраняет следующие локальные правки',async t=>{
  const {pendingSave,replaySave}=await import('../src/editor-recovery.js')
  const store=new Map()
  globalThis.sessionStorage={getItem:key=>store.get(key),setItem:(key,v)=>store.set(key,v)}
  t.after(()=>delete globalThis.sessionStorage)
  const workspace={user:{id:'u'},organizations:[{id:'p',role:'editor'}]}
  const sent={title:'Пост',body:'Отправлено',status:'draft',platforms:['vk'],organization:'p',removed:'Поле',image:'x'.repeat(5000)}
  const attempt={id:'a',draft:sent}
  const saved={...sent,id:'p1',revision:2,lastEditorSaveId:'a'}
  const latest={...sent,body:'Набрано после отправки',newField:true}
  delete latest.removed
  for(const draft of [sent,latest]){
    const record={id:'p1',revision:1,draft,attempt:pendingSave(attempt,draft)}
    assert.deepEqual(replaySave(record).draft,sent)
    assert.equal(record.attempt.previous.image,undefined)
    writeRecovery('u',record)
    const result=readRecovery(workspace,[saved])
    assert.equal(result.conflict,false)
    assert.equal(result.revision,2)
    assert.deepEqual(result.draft,draft===latest?latest:undefined)
    assert.equal(readRecovery(workspace,[{...saved,lastEditorSaveId:'foreign'}]).conflict,true)
    assert.equal(readRecovery(workspace,[{...saved,status:'ready'}]).conflict,true)
    assert.equal(readRecovery(workspace,[{...saved,revision:3}]).conflict,true)
  }
})
