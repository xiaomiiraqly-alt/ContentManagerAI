import {vkText} from '../server/vk-delivery.mjs'
import assert from 'node:assert/strict'

export function vkMediaTransport(photo,document,incomplete=false){
  const media=[{type:'photo',photo:{owner_id:-7,id:10,access_key:'abc'}},{type:'doc',doc:{owner_id:5,id:20}}]
  const calls=[]
  async function request(endpoint,{body}){
    const method=new URL(endpoint).pathname.split('/').pop()
    calls.push(method)
    if(method.endsWith('getWallUploadServer'))return Response.json({response:{upload_url:'https://upload.vk.com/'+method.split('.')[0]}})
    if(method==='photos' || method==='docs'){
      const image=method==='photos'
      assert.deepEqual(Buffer.from(await body.get(image?'photo':'file').arrayBuffer()),image?photo:document)
      return Response.json(image?{server:1,photo:'receipt',hash:'hash'}:{file:'file-receipt'})
    }
    if(method==='photos.saveWallPhoto')return Response.json({response:[media[0].photo]})
    if(method==='docs.save')return Response.json({response:media[1]})
    if(method==='wall.post'){
      assert.equal(body.get('attachments'),'photo-7_10_abc,doc5_20')
      return Response.json({response:{post_id:71}})
    }
    assert.equal(method,'wall.getById')
    return Response.json({response:{items:[{owner_id:-23457,id:71,date:1796100000,attachments:incomplete?[]:media}]}})
  }
  return {request,calls}
}

export async function verifyVkFailureModes(){
  const photo=Buffer.from('photo'),doc=Buffer.from('text')
  const files=[{kind:'photo',blob:new Blob([photo]),name:'test.png'},{kind:'document',blob:new Blob([doc]),name:'test.txt'}]
  async function send(request,allowed){return vkText('23457','test','Материал',request,'job',files,async()=>allowed)}
  const paused=vkMediaTransport(photo,doc)
  assert.equal((await send(paused.request,false)).state,'cancelled')
  assert.ok(!paused.calls.includes('wall.post'))
  const missing=vkMediaTransport(photo,doc,true)
  const result=await send(missing.request,true)
  assert.equal(result.state,'unknown')
  assert.equal(result.id,'-23457_71')
  let calls=0
  assert.equal((await send(async()=>{calls++;return Response.json({response:{upload_url:'https://example.org/file'}})},true)).state,'failed')
  assert.equal(calls,1)
}
