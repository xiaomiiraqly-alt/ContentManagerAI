import {test} from 'node:test'
import assert from 'node:assert/strict'
import {telegramText} from '../server/telegram-delivery.mjs'

for(const kinds of [['photo','video'],['document','document']]){
  test('Telegram group '+kinds.join('+'),async()=>{
    const attachments=kinds.map((kind,index)=>({kind,name:'fixture'+index,caption:'Файл '+index,blob:new Blob(['data'+index])}))
    const result=await telegramText('-10012','test','',async(endpoint,options)=>{
      assert.ok(endpoint.endsWith('/sendMediaGroup'))
      const items=JSON.parse(options.body.get('media'))
      assert.deepEqual(items.map(item=>item.type),kinds)
      for(const [index,item] of items.entries()){
        assert.equal(await options.body.get(item.media.slice('attach://'.length)).text(),'data'+index)
        assert.equal(item.caption,'Файл '+index)
      }
      return Response.json({ok:true,result:kinds.map((kind,index)=>({
        chat:{id:-10012},media_group_id:'group',date:1796100000,message_id:index+1,
        [kind]:kind==='photo'?[{file_id:'photo'}]:{file_id:kind}
      }))})
    },'job',attachments)
    assert.equal(result.state,'sent')
    assert.deepEqual(result.ids,['1','2'])
  })
}
test('A receipt for the wrong type requires reconciliation',async()=>{
  const send=async()=>Response.json({ok:true,result:{chat:{id:-10012},message_id:4,date:1796100000,document:{file_id:'file'}}})
  const result=await telegramText('-10012','test','',send,'job',[{kind:'video',name:'clip.mp4',caption:'',blob:new Blob(['fixture'])}])
  assert.equal(result.state,'unknown')
})
