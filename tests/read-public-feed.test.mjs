import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import test from 'node:test'
import {readPublicFeed} from '../server/read-public-feed.mjs'

const url='https://news.example.org/feed.xml'
const address={address:'93.184.216.34',family:4}
const lookup=async()=>[address]
function response({statusCode=200,headers={},chunks=[Buffer.from('<rss/>')],complete=true}={}){
  return (_url,_opts,callback)=>{
    const req=new EventEmitter()
    queueMicrotask(()=>callback(Object.assign(Readable.from(chunks),{statusCode,headers,complete})))
    return req
  }
}

test('исходное имя сохраняется для HTTPS, соединение привязано к проверенному адресу',async()=>{
  let lookups=0
  const result=await readPublicFeed(url,{
    lookup:async name=>{assert.equal(name,'news.example.org');lookups++;return [address]},
    get:(target,opts,done)=>{
      assert.equal(target.href,url)
      assert.equal(opts.agent,false)
      assert.equal(opts.headers.authorization,undefined)
      opts.lookup(target.hostname,{},(err,ip,family)=>{assert.ifError(err);assert.equal(ip,address.address);assert.equal(family,4)})
      return response()(target,opts,done)
    }
  })
  assert.equal(lookups,1)
  assert.equal(result,'<rss/>')
})

test('адрес и все DNS-ответы проверяются до обращения к серверу',async()=>{
  let calls=0
  const get=()=>{calls++;throw new Error('Вызов транспорта запрещён')}
  for(const input of ['http://news.example.org','https://user:pass@news.example.org','https://127.0.0.1','https://[::1]','https://[::ffff:7f00:1]']){
    await assert.rejects(readPublicFeed(input,{lookup,get}),{statusCode:422})
  }
  await assert.rejects(readPublicFeed(url,{lookup:async()=>[address,{address:'10.0.0.1',family:4}],get}),{statusCode:422})
  assert.equal(calls,0)
})

test('редирект не выполняется; проверяются размер ответа, полнота и кодировка',async()=>{
  for(const options of [{statusCode:302,headers:{location:'https://other.example'}},{headers:{'content-length':'1048577'}},{chunks:[Buffer.alloc(1024*1024),Buffer.from('x')]},{complete:false},{chunks:[Buffer.from([0xff])]},{headers:{'content-encoding':'gzip'}}]){
    await assert.rejects(readPublicFeed(url,{lookup,get:response(options)}),{statusCode:422})
  }
})

test('ожидание DNS и чтение ответа заканчиваются по сроку',async()=>{
  await assert.rejects(readPublicFeed(url,{lookup:()=>new Promise(()=>{}),dnsMs:10,get:response()}),{statusCode:422})
  let aborted=false
  const get=(_url,opts)=>{
    const req=new EventEmitter()
    opts.signal.addEventListener('abort',()=>{aborted=true;req.emit('error',new Error('abort'))},{once:true})
    return req
  }
  await assert.rejects(readPublicFeed(url,{lookup,get,requestMs:10}),{statusCode:422})
  assert.ok(aborted)
})
