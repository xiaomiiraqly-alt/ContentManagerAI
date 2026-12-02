import test from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {requestFreeEditorial} from '../server/free-ai-transport.mjs'

const input={action:'process-step',channels:['vk'],title:'Задание',body:'Подготовить черновик',category:'Природа'}
const model={kind:'groq',baseUrl:'https://api.groq.com/openai/v1',model:'test-model',allowExternal:true,freeConfirmed:true,apiKey:'fixture-secret',allowedOrigin:'https://api.groq.com'}
const address={address:'93.184.216.34',family:4}
const completion={choices:[{message:{content:'Черновик'}}],usage:{total_tokens:12}}

function mockRequest(code,body,inspect){
  return (url,options,callback)=>{
    const req=new EventEmitter()
    req.end=text=>{
      inspect?.(url,options,JSON.parse(text))
      queueMicrotask(()=>callback(Object.assign(Readable.from([Buffer.from(body)]),{statusCode:code,headers:{},complete:true})))
    }
    return req
  }
}

test('бесплатный подтверждённый маршрут закрепляет DNS и получает только данные операции',async()=>{
  let calls=0
  const result=await requestFreeEditorial({...input,ignore:'скрыто'},model,{lookup:async()=>[address],
    request:mockRequest(200,JSON.stringify(completion),(url,opts,data)=>{
      calls++
      assert.equal(url.href,'https://api.groq.com/openai/v1/chat/completions')
      assert.equal(opts.headers.authorization,'Bearer fixture-secret')
      opts.lookup(url.hostname,{},(err,ip,family)=>{assert.ifError(err);assert.equal(ip,address.address);assert.equal(family,4)})
      assert.equal(opts.agent,false)
      assert.equal(JSON.parse(data.messages[1].content).body,input.body)
      assert.ok(!JSON.stringify(data).includes('скрыто'))
    })})
  assert.equal(calls,1)
  assert.deepEqual(result,{status:200,tokens:12,data:{text:'Черновик'}})
})

test('адрес, разрешение передачи, тариф, ключ и все DNS-ответы проверяются до отправки',async()=>{
  let calls=0
  const request=()=>{calls++;throw new Error()}
  const patches=[{allowExternal:false},{freeConfirmed:false},{allowedOrigin:undefined},{allowedOrigin:'https://bad.example'},
    {baseUrl:'https://api.groq.com.bad.example/v1'},{baseUrl:'http://api.groq.com/v1'},
    {baseUrl:'https://u@api.groq.com/v1'},{kind:'openai-compatible',allowedOrigin:'https://other.example'},
    {kind:'openai-compatible',allowedOrigin:'https://api.groq.com/?secret'},{kind:'ollama'},
    {kind:'openrouter',baseUrl:'https://openrouter.ai/api/v1',allowedOrigin:'https://openrouter.ai',model:'priced-model'}]
  for(const patch of patches)assert.equal((await requestFreeEditorial(input,{...model,...patch},{lookup:async()=>[address],request})).status,503)
  assert.equal((await requestFreeEditorial(input,model,{lookup:async()=>[address,{address:'10.0.0.1',family:4}],request})).status,503)
  assert.equal(calls,0)
})

test('локальные маршруты не передают ключ; поддерживаются настроенные публичные адреса',async()=>{
  for(const kind of ['ollama','llama.cpp']){
    const result=await requestFreeEditorial(input,{...model,kind,baseUrl:'http://127.0.0.1:1111/v1',allowExternal:false,freeConfirmed:false},
      {lookup:async()=>{throw new Error()},request:mockRequest(200,JSON.stringify(completion),(_url,opts)=>assert.equal(opts.headers.authorization,undefined))})
    assert.equal(result.status,200)
  }
  for(const [kind,origin] of [['zai','https://api.z.ai'],['openrouter','https://openrouter.ai'],['gemini','https://generativelanguage.googleapis.com'],['cloudflare','https://api.cloudflare.com'],['openai-compatible','https://models.example.org:8443']]){
    const route={...model,kind,model:'fixture:free',baseUrl:origin+'/v1',allowedOrigin:origin}
    assert.equal((await requestFreeEditorial(input,route,{lookup:async()=>[address],request:mockRequest(200,JSON.stringify(completion))})).status,200)
  }
})

test('редирект не выполняется, 429 пригоден для резерва, ошибки скрывают тело ответа',async()=>{
  let calls=0
  for(const [status,expected] of [[302,502],[429,429],[401,502]]){
    const res=await requestFreeEditorial(input,model,{lookup:async()=>[address],request:mockRequest(status,'fixture-secret',()=>calls++)})
    assert.equal(res.status,expected)
    assert.equal(res.retryable,status===429)
    assert.ok(!JSON.stringify(res).includes('fixture-secret'))
  }
  assert.equal(calls,3)
  const receipt=await requestFreeEditorial(input,{...model,kind:'openrouter',model:'fixture:free',baseUrl:'https://openrouter.ai/api/v1',allowedOrigin:'https://openrouter.ai'},{
    lookup:async()=>[address],request:mockRequest(200,JSON.stringify({...completion,usage:{total_tokens:12,cost:0.01}}))})
  assert.equal(receipt.reportedUsd,0.01)
  const bad=await requestFreeEditorial(input,model,{lookup:async()=>[address],request:mockRequest(200,'x'.repeat(1024*1024+1))})
  assert.equal(bad.status,502)
})

test('private model service requires exact approved origin and exclusively private DNS',async()=>{
  const baseUrl='http://model:11434/v1'
  const config={kind:'ollama',baseUrl,model:'fixture',localModelOrigin:'http://model:11434'}
  const privateIP={address:'172.20.0.4',family:4}
  let calls=0
  const send=(route,addresses)=>requestFreeEditorial(input,route,{
    lookup:async()=>addresses,request:mockRequest(200,JSON.stringify(completion),()=>calls++)
  })
  assert.equal((await send(config,[privateIP])).status,200)
  assert.equal((await send({...config,kind:'llama.cpp'},[privateIP])).status,200)
  assert.equal((await send({...config,localModelOrigin:'http://model:9999'},[privateIP])).status,503)
  assert.equal((await send(config,[privateIP,address])).status,503)
  assert.equal(calls,2)
})

test('llama.cpp получает схему запрошенных площадок, текстовый этап остаётся свободным',async()=>{
  const provider={kind:'llama.cpp',baseUrl:'http://127.0.0.1:8009/v1',model:'fixture'}
  const channels=['telegram','max']
  const result={body:'Текст',versions:{telegram:'Версия 1',max:'Версия 2'},hashtags:['#Тема']}
  const json=JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]})
  let payload
  const request=mockRequest(200,json,(_url,_options,body)=>{payload=body})
  assert.equal((await requestFreeEditorial({...input,action:'generate',channels},provider,{request})).status,200)
  assert.deepEqual(payload.response_format.json_schema.schema.properties.versions.required,channels)
  assert.equal(payload.response_format.json_schema.schema.additionalProperties,false)
  await requestFreeEditorial(input,provider,{request})
  assert.equal(payload.response_format,undefined)
  await requestFreeEditorial({...input,action:'generate',channels},model,{lookup:async()=>[address],request})
  assert.equal(payload.response_format,undefined)
})
