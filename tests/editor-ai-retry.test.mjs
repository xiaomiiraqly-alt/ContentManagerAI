import test from 'node:test'
import assert from 'node:assert/strict'
import {editorialRequestBody,generateEditorialText} from '../ai-server.js'

const input={action:'hashtags',title:'Полевой учёт',category:'Природа',body:'Начался учёт птиц.',channels:['telegram']}
const config={EDITOR_AI_MODEL:'primary',EDITOR_AI_FALLBACK_MODEL:'reserve'}

test('локальное ограничение передаёт очереди время повтора при недоступном резерве',async t=>{
  const before=Date.now()
  const models=[]
  t.mock.method(globalThis,'fetch',async (_url,request)=>{
    const {model}=JSON.parse(request.body)
    models.push(model)
    return model==='primary' ? new Response(null,{status:429,headers:{'Retry-After':'120'}}) : new Response(null,{status:503})
  })
  const result=await generateEditorialText(input,config)
  assert.deepEqual(models,['primary','reserve'])
  assert.equal(result.status,429)
  assert.ok(result.retryAt.getTime()>=before+120_000 && result.retryAt.getTime()<=Date.now()+120_000)
})

test('локальный резерв выполняет операцию при исчерпании квоты первой модели',async t=>{
  t.mock.method(globalThis,'fetch',async (_url,request)=>{
    if(JSON.parse(request.body).model==='primary')return new Response(null,{status:429})
    return Response.json({choices:[{message:{content:JSON.stringify({hashtags:['птицы']})}}]})
  })
  const result=await generateEditorialText(input,config)
  assert.equal(result.status,200)
  assert.deepEqual(result.data.hashtags,['#птицы'])
})

test('редактор получает заметку о расхождении даже без выбранных выдержек',()=>{
  const sourceConflict='Даты в двух редакциях различаются.'
  const {messages}=editorialRequestBody({...input,evidence:[],sourceConflict},'local')
  assert.equal(JSON.parse(messages[1].content).sourceConflict,sourceConflict)
})

test('дословная инструкция по стилю площадки отклоняется вместо публикации',async t=>{
  const {platformStyles}=await import('../src/editor-data.js')
  t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{
    content:JSON.stringify({body:'Учитываем птиц.',versions:{telegram:platformStyles.telegram}})
  }}]}))
  assert.equal((await generateEditorialText({...input,action:'generate'},config)).status,502)
})

test('тайм-аут локальной модели имеет ограниченный диапазон',async()=>{
  const {localModelTimeout}=await import('../ai-server.js')
  assert.equal(localModelTimeout({EDITOR_AI_LOCAL_TIMEOUT_SECONDS:'180'}),180000)
  for(const value of [undefined,'0','301','1.5','bad']){
    assert.equal(localModelTimeout({EDITOR_AI_LOCAL_TIMEOUT_SECONDS:value}),60000)
  }
})
