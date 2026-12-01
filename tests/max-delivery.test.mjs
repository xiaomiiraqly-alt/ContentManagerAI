import {test} from 'node:test'
import assert from 'node:assert/strict'
import {maxMessage,maxText} from '../server/max-delivery.mjs'

test('MAX retains literal HTML, styles and exact int64 recipients',async()=>{
  assert.deepEqual(maxMessage('<b>текст</b>'),{text:'<b>текст</b>'})
  assert.deepEqual(maxMessage('_лес_ & река'),{text:'<i>лес</i> &amp; река',format:'html'})
  const result=await maxText('-9007199254740993','test','пост',async()=>new Response(
    '{"message":{"recipient":{"chat_id":-9007199254740993,"chat_type":"channel"},"body":{"mid":"mid.1"},"timestamp":1796100000000}}'))
  assert.deepEqual(result,{state:'sent',id:'mid.1',at:new Date(1796100000000).toISOString()})
})

test('MAX separates explicit rejection from uncertain outcomes',async()=>{
  const send=response=>maxText('-1','test','пост',async()=>response)
  assert.equal((await send(Response.json({code:'chat.denied'},{status:403}))).state,'failed')
  assert.equal((await send(Response.json({code:'server.error'},{status:503}))).state,'unknown')
  assert.equal((await send(Response.json({message:{recipient:{chat_id:-2,chat_type:'channel'},body:{mid:'other'},timestamp:1796100000000}}))).state,'unknown')
  assert.equal((await send(new Response(''))).state,'unknown')
})

test('MAX upload failure precedes publication; incomplete receipt retains message ID',async()=>{
  const files=[{kind:'document',name:'test.txt',blob:new Blob(['document'])}]
  const failed=await maxText('-1','test','Текст',async endpoint=>{
    assert.ok(endpoint.endsWith('uploads?type=file'))
    return new Response('',{status:503})
  },'job',files)
  assert.equal(failed.state,'failed')
  const result=await maxText('-1','test','Текст',async endpoint=>{
    if(endpoint.includes('/uploads?'))return Response.json({url:'https://fu.oneme.ru/upload'})
    if(endpoint==='https://fu.oneme.ru/upload')return Response.json({token:'file-token'})
    return Response.json({message:{recipient:{chat_id:-1,chat_type:'channel'},timestamp:1796100000000,body:{mid:'mid.only',attachments:[]}}})
  },'job',files)
  assert.equal(result.state,'unknown')
  assert.equal(result.id,'mid.only')
})

test('MAX retries an explicitly unprocessed attachment using the same token',async()=>{
  let posts=0,uploads=0,checks=0
  const files=[{kind:'document',name:'test.txt',blob:new Blob(['document'])}]
  const result=await maxText('-1','test','Текст',async(endpoint,options)=>{
    if(endpoint.includes('/uploads?'))return Response.json({url:'https://fu.oneme.ru/upload'})
    if(endpoint==='https://fu.oneme.ru/upload'){uploads++;return Response.json({token:'file-token'})}
    posts++
    const {attachments}=JSON.parse(options.body)
    assert.equal(attachments[0].payload.token,'file-token')
    if(posts===1)return Response.json({code:'attachment.not.ready'},{status:400})
    return Response.json({message:{recipient:{chat_id:-1,chat_type:'channel'},timestamp:1796100000000,body:{mid:'ready',attachments}}})
  },'job',files,async()=>{checks++;return true})
  assert.equal(result.state,'sent')
  assert.deepEqual([uploads,posts,checks],[1,2,2])
})
