import assert from 'node:assert/strict'
import {test} from 'node:test'
import {vkText} from '../server/vk-delivery.mjs'

test('VK keeps the created ID if read-back times out or returns another owner',async()=>{
  for(const read of [()=>{throw new Error('test timeout')},()=>Response.json({response:{items:[{owner_id:-8,id:42,date:1796100000}]}})]){
    const methods=[]
    const result=await vkText('-7','test','Текст',async endpoint=>{
      methods.push(endpoint.split('/').pop())
      return methods.length===1?Response.json({response:{post_id:42}}):read()
    },'sample')
    assert.deepEqual(methods,['wall.post','wall.getById'])
    assert.equal(result.state,'unknown')
    assert.equal(result.id,'-7_42')
    assert.equal(result.at,undefined)
  }
})
test('VK distinguishes rejection from a broken response',async()=>{
  const send=response=>vkText('7','test','Текст',async()=>response,'sample')
  assert.equal((await send(Response.json({error:{error_code:15}}))).state,'failed')
  assert.equal((await send(new Response(''))).state,'unknown')
})
