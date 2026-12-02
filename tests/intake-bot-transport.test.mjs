import test from 'node:test'
import assert from 'node:assert/strict'
import {botTransport} from '../server/intake-bot-transport.mjs'

test('адаптеры читают оригиналы и посылают вопросы с привязкой к исходному сообщению',async()=>{
 const calls=[],reads=[]
 const transport=botTransport(async(url,options)=>{
  calls.push({url,options})
  const reply=url.includes('/getFile')?{ok:true,result:{file_path:'documents/file_5.txt',file_size:8}}:
    url.includes('telegram.org')?{ok:true,result:{message_id:123}}:{message:{body:{mid:'result-id'}}}
  return new Response(JSON.stringify(reply),{status:200})
 },async(url,options)=>{reads.push({url,options});return {raw:Buffer.from('original')}})
 assert.equal((await transport.download('telegram','synthetic',{reference:'document id'})).toString(),'original')
 assert.equal(reads[0].url,'https://api.telegram.org/file/botsynthetic/documents/file_5.txt')
 assert.equal((await transport.download('max','synthetic',{url:'https://example.org/file'})).toString(),'original')
 assert.equal(reads[1].options.maxBytes,20*1024*1024)
 assert.equal(await transport.send('telegram','synthetic',{chat_id:'55',message_id:'10'},'Уточните место.'),'123')
 assert.deepEqual(JSON.parse(calls[1].options.body),{chat_id:'55',text:'Уточните место.',reply_parameters:{message_id:10}})
 assert.equal(await transport.send('max','synthetic',{chat_id:'-10',message_id:'mid-a'},'Когда?'),'result-id')
 assert.deepEqual(JSON.parse(calls[2].options.body),{text:'Когда?',link:{type:'reply',mid:'mid-a'}})
 assert.equal(calls[2].options.headers.authorization,'synthetic')
 const unavailable=botTransport(async()=>new Response('',{status:503}))
 await assert.rejects(unavailable.send('telegram','x',{chat_id:'1',message_id:'4'},'Вопрос'),e=>e.statusCode===502)
})
