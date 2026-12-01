import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {requestLocalEmbeddings} from '../server/local-embeddings.mjs'

const route={kind:'llama.cpp',local:true,model:'intfloat/multilingual-e5-small',baseUrl:'http://model.private:8080/v1',
  localModelOrigin:'http://model.private:8080'}
const privateIp={address:'192.168.10.2',family:4}
const publicIp={address:'93.184.216.34',family:4}
const vector=(first=3,second=4)=>[first,second,...Array(382).fill(0)]
function fixture(data,{purpose='query',addresses=[privateIp],status=200}={}){
  const calls=[]
  return {purpose,calls,lookup:async()=>addresses,request(url,options,respond){
    const req=new EventEmitter()
    req.end=text=>{
      let pinned
      options.lookup(url.hostname,{},(_,ip)=>{pinned=ip})
      calls.push({pinned,url:url.href,body:JSON.parse(text),headers:options.headers})
      const res=Object.assign(Readable.from([Buffer.from(JSON.stringify({data}))]),{complete:true,statusCode:status,headers:{'retry-after':'90'}})
      queueMicrotask(()=>respond(res))
    }
    return req
  }}
}

test('локальный запрос закрепляет частный адрес, добавляет E5-префикс, упорядочивает и нормализует',async()=>{
  for(const purpose of ['query','passage']){
    const deps=fixture([{index:1,embedding:vector(Number.MIN_VALUE,0)},{index:0,embedding:vector()}],{purpose})
    const result=await requestLocalEmbeddings([' Клён ','Лес'],route,deps)
    assert.equal(result.status,200)
    assert.deepEqual(result.vectors.map(v=>v.slice(0,2)),[[0.6,0.8],[1,0]])
    assert.deepEqual(deps.calls,[{pinned:privateIp.address,url:route.baseUrl+'/embeddings',
      body:{model:route.model,input:[purpose+': Клён',purpose+': Лес'],encoding_format:'float'},
      headers:{'accept-encoding':'identity','content-type':'application/json'}}])
  }
})

test('сетевые ограничения применяются до передачи и ошибки поставщика скрывают данные',async()=>{
  for(const [patch,addresses] of [[{local:false},[privateIp]],[{kind:'groq'},[privateIp]],[{apiKey:'private'},[privateIp]],
    [{localModelOrigin:''},[privateIp]],[{baseUrl:'http://admin@model.private:8080'},[privateIp]],[{},[privateIp,publicIp]]]){
    const deps=fixture([],{addresses})
    assert.equal((await requestLocalEmbeddings(['Запрос'],{...route,...patch},deps)).status,503)
    assert.equal(deps.calls.length,0)
  }
  const deps=fixture('hidden',{status:429})
  const reply=await requestLocalEmbeddings(['Запрос'],{...route,kind:'ollama',baseUrl:'http://127.0.0.1:8080/v1',localModelOrigin:''},deps)
  assert.equal(reply.status,429)
  assert.equal(reply.retryAfterSeconds,90)
  assert.ok(!JSON.stringify(reply).includes('hidden'))
  assert.equal(deps.calls[0].pinned,'127.0.0.1')
})

test('неполные, повторные, нечисловые и нулевые результаты отвергаются целиком',async()=>{
  const row={index:0,embedding:vector()}
  for(const rows of [[],[row],[row,row],[row,{...row,index:2}],[row,{index:1,embedding:[...vector(),0]}],
    [row,{index:1,embedding:vector('3',4)}],[row,{index:1,embedding:vector(null,0)}],[row,{index:1,embedding:vector(0,0)}]]){
    const result=await requestLocalEmbeddings(['раз','два'],route,fixture(rows))
    assert.equal(result.status,502)
    assert.equal(result.vectors,undefined)
  }
})

test('некорректная серия и назначение не вызывают модель',async()=>{
  for(const [texts,purpose] of [[[],'query'],[Array(33).fill('a'),'passage'],[['  '],'query'],[['a'.repeat(4001)],'query'],
    [Array(9).fill('a'.repeat(4000)),'passage'],[[42],'query'],[['текст'],'other']]){
    const deps=fixture([],{purpose})
    assert.equal((await requestLocalEmbeddings(texts,route,deps)).status,422)
    assert.equal(deps.calls.length,0)
  }
})
