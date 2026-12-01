import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import {requestFreeSearch,requestFreeImageSearch} from '../server/free-search-transport.mjs'

const query='Заповедники & природа'
const provider={kind:'tavily',local:false,freeConfirmed:true,allowExternal:true,apiKey:'fixture-secret',
  baseUrl:'https://api.tavily.com',allowedOrigin:'https://api.tavily.com'}
const local={kind:'searxng',local:true,allowExternal:true,baseUrl:'http://search.home.arpa:8888'}
const env={AI_GATEWAY_LOCAL_ORIGINS:local.baseUrl}
const publicIP={address:'93.184.216.34',family:4}
const privateIP={address:'192.168.10.5',family:4}
const source={title:'Доклад',url:'https://nature.example.org/news',publishedDate:'2025-03-02',content:'Фрагмент'}

function transport(rows,{addresses=[publicIP],code=200,headers={}}={}){
  const calls=[]
  const lookup=async()=>addresses
  function request(url,options,respond){
    const req=new EventEmitter()
    req.end=data=>{
      let pinned
      options.lookup(url.hostname,{},(err,ip)=>{assert.ifError(err);pinned=ip})
      calls.push({url,method:options.method,headers:options.headers,pinned,body:data&&JSON.parse(data)})
      const stream=Readable.from([Buffer.from(JSON.stringify(rows))])
      queueMicrotask(()=>respond(Object.assign(stream,{statusCode:code,headers,complete:true})))
    }
    return req
  }
  return {calls,lookup,request,env}
}

test('SearXNG отправляет только строку на разрешённый локальный адрес и закрепляет DNS',async()=>{
  const dep=transport({results:[source]},{addresses:[privateIP]})
  const result=await requestFreeSearch(query,local,dep)
  assert.deepEqual(result,{status:200,data:{results:[{title:source.title,url:source.url,excerpt:source.content,date:source.publishedDate}]}})
  const [call]=dep.calls
  assert.equal(call.method,'GET')
  assert.deepEqual(Object.fromEntries(call.url.searchParams),{q:query,format:'json'})
  assert.equal(call.url.pathname,'/search')
  assert.equal(call.pinned,privateIP.address)
  assert.equal(call.headers.authorization,undefined)
  assert.equal(call.body,undefined)
})

test('Tavily и Exa отправляют только запрос и параметры поиска, фильтруют ссылки и повторения',async()=>{
  for(const kind of ['tavily','exa']){
    const base=kind==='exa'?'https://api.exa.ai':provider.baseUrl
    const route={...provider,kind,baseUrl:base+'/search/',allowedOrigin:base}
    const item=kind==='exa'?{...source,highlights:['Первый','второй']}:source
    const rows=[item,{...item,url:item.url+'#copy'},...['file:///fixture','http://127.0.0.1/x','https://example.org/?token=test'].map(url=>({...item,url}))]
    const dep=transport({results:rows})
    const result=await requestFreeSearch(query,route,dep)
    assert.equal(result.status,200)
    assert.deepEqual(result.data.results,[{title:source.title,url:source.url,excerpt:kind==='exa'?'Первый второй':source.content,date:source.publishedDate}])
    const [call]=dep.calls
    assert.equal(call.method,'POST')
    assert.equal(call.url.href,base+'/search')
    assert.equal(call.pinned,publicIP.address)
    assert.equal(call.headers[kind==='exa'?'x-api-key':'authorization'],kind==='exa'?provider.apiKey:'Bearer '+provider.apiKey)
    assert.deepEqual(call.body,kind==='exa'?{query,numResults:10,contents:{highlights:true}}:{query,max_results:10,search_depth:'basic'})
  }
})

test('до передачи проверяются запрос, origin, согласие и все адреса DNS',async()=>{
  for(const [text,route,addresses,status] of [
    [{query,privateMaterial:'пример'},provider,[publicIP],422],['x'.repeat(501),provider,[publicIP],422],
    [query,{...provider,allowExternal:false},[publicIP],503],[query,{...provider,freeConfirmed:false},[publicIP],503],
    [query,{...provider,allowedOrigin:'https://other.example'},[publicIP],503],
    [query,{...provider,baseUrl:'https://api.tavily.com.other.example'},[publicIP],503],
    [query,provider,[publicIP,privateIP],503],[query,local,[privateIP,publicIP],503],
    [query,{...local,baseUrl:'http://other.lan'},[privateIP],503],[query,{...local,apiKey:'private'},[privateIP],503]
  ]){
    const dep=transport({results:[]},{addresses})
    assert.equal((await requestFreeSearch(text,route,dep)).status,status)
    assert.equal(dep.calls.length,0)
  }
})

test('редирект не выполняется, 429 сохраняет отсрочку, неправильный формат отклоняется',async()=>{
  for(const [code,status] of [[302,502],[429,429],[200,502]]){
    const dep=transport({message:'fixture-secret'},{code,headers:{location:'https://other.example','retry-after':'90'}})
    const result=await requestFreeSearch(query,provider,dep)
    assert.equal(result.status,status)
    assert.equal(dep.calls.length,1)
    if(code===429)assert.equal(result.retryAfterSeconds,90)
    assert.ok(!JSON.stringify(result).includes('fixture-secret'))
  }
})

test('SearXNG images возвращает страницу, файл и только известные права',async()=>{
  const imageUrl='https://cdn.example.org/shared.jpg'
  const dep=transport({results:[{...source,img_src:imageUrl,author:'Архив',license:'CC BY'},{img_src:imageUrl},
    {img_src:'http://127.0.0.1/x'},{img_src:'https://public.example.org/b.jpg',url:'https://public.example.org/b.jpg'}]},{addresses:[privateIP]})
  const reply=await requestFreeImageSearch(query,local,dep)
  assert.deepEqual(reply.data.results,[{imageUrl,url:source.url,title:source.title,author:'Архив',terms:'CC BY'},
    {imageUrl:'https://public.example.org/b.jpg',url:'',title:'',author:'',terms:''}])
  assert.deepEqual(Object.fromEntries(dep.calls[0].url.searchParams),{q:query,format:'json',categories:'images'})
  assert.equal(dep.calls.length,1)
})

test('Tavily поддерживает файлы с описанием и без него, не выдумывает страницу источника',async()=>{
  const first='https://images.example.org/1.jpg',second='https://images.example.org/2.jpg'
  const dep=transport({images:[first,{url:second,description:'Птица'},first],results:[source]})
  const reply=await requestFreeImageSearch(query,provider,dep)
  assert.deepEqual(reply.data.results,[{imageUrl:first,url:'',title:'',author:'',terms:''},
    {imageUrl:second,url:'',title:'Птица',author:'',terms:''}])
  assert.deepEqual(dep.calls[0].body,{query,max_results:10,search_depth:'basic',include_images:true,include_image_descriptions:true})
  const unavailable=await requestFreeImageSearch(query,{...provider,kind:'exa'},dep)
  assert.equal(unavailable.status,503)
  assert.equal((await requestFreeImageSearch(query,{...provider,allowExternal:false},dep)).status,503)
  assert.equal(dep.calls.length,1)
})