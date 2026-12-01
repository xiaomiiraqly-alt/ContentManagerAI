import test from 'node:test'
import assert from 'node:assert/strict'
import {telegramArchive} from '../src/telegram-archive.js'
import {archivePage} from '../server/social-archive.mjs'
import {subscriberCount} from '../server/channel-observations.mjs'
import {inspectPlacement,withdrawPlacement} from '../server/placement-operations.mjs'
import {replacePlacementMedia} from '../server/replace-placement-media.mjs'
import {topicReport} from '../server/editorial-performance.mjs'
import {vkText} from '../server/vk-delivery.mjs'
import {telegramText} from '../server/telegram-delivery.mjs'
const reply=b=>async()=>Response.json(b)
test('archive readers match channel identity, rich text and source time',async()=>{
  const data={type:'private_channel',id:543,messages:[{id:2,type:'message',date_unixtime:'1770000000',text:['раз ',{text:'два'}]}]}
  assert.equal(telegramArchive(data,{platform:'telegram',external_id:'-100543'})[0].text,'раз два')
  assert.throws(()=>telegramArchive(data,{platform:'telegram',external_id:'-100987'}))
  const vk=await archivePage('vk','-7','local',0,reply({response:{items:[{owner_id:-9,id:1,text:'other',date:1770000000},{owner_id:-7,id:8,text:'test',date:1770000000}]}}))
  assert.equal(vk.items[0].externalId,'-7_8');assert.equal(vk.items.length,1)
  const max=await archivePage('max','-7','local',0,reply({messages:[{recipient:{chat_id:-7,chat_type:'channel'},body:{mid:'a',text:'test'},url:'https://max.ru/c/a',timestamp:1770000000000}]}))
  assert.equal(max.items[0].externalId,'a')
})
test('subscription observations distinguish zero, missing and incorrect identities',async()=>{
  assert.equal(await subscriberCount('telegram','-1007','local',reply({ok:true,result:0})),0)
  assert.equal(await subscriberCount('max','-7','local',reply({chat_id:-8,type:'channel',participants_count:55})),null)
  assert.equal(await subscriberCount('vk','-7','local',reply({response:{groups:[{id:7,members_count:53}]}})),53)
})
test('late read-back and withdrawal fail closed on inaccessible or changed posts',async()=>{
  const row={platform:'vk',target:'-7',receipt:'-7_2',latest:'original',snapshot:{}}
  const changed=reply({response:{items:[{owner_id:-7,id:2,text:'edited'}]}})
  assert.equal(await inspectPlacement(row,'local',changed),'different')
  const calls=[]
  assert.equal(await withdrawPlacement(row,'local',async url=>{calls.push(url);return changed()}),'manual')
  assert.equal(calls.length,1)
  assert.equal(await withdrawPlacement(row,'local',async url=>url.endsWith('wall.delete')?Response.json({response:1}):Response.json({response:{items:[{owner_id:-7,id:2,text:'original'}]}})),'confirmed')
})
test('approved VK video checks upload identity and verified published attachment',async()=>{
  const file={kind:'video',name:'clip.mp4',blob:new Blob(['mock'])}
  async function request(url,{body}){
    if(url.endsWith('video.save'))return Response.json({response:{owner_id:-7,video_id:11,upload_url:'https://upload.vk.com/video'}})
    if(url.endsWith('/video')){assert.equal(body.get('video_file').name,'clip.mp4');return Response.json({owner_id:-7,video_id:11})}
    if(url.endsWith('wall.post')){assert.equal(body.get('attachments'),'video-7_11');return Response.json({response:{post_id:20}})}
    return Response.json({response:{items:[{owner_id:-7,id:20,date:1770000000,attachments:[{type:'video',video:{owner_id:-7,id:11}}]}]}})
  }
  assert.equal((await vkText('-7','local','test',request,'mock',[file])).state,'sent')
})
test('Telegram retries only an explicit rate refusal and routes album changes to manual',async()=>{
  const refusal=await telegramText('-1001','local','test',async()=>Response.json({ok:false,error_code:429,parameters:{retry_after:70}},{status:429}))
  assert.equal(refusal.retryAfter,70)
  const unknown=await telegramText('-1001','local','test',async()=>{throw new Error('dropped')})
  assert.equal(unknown.state,'unknown');assert.equal(unknown.retryAfter,undefined)
  const row={platform:'telegram',latest:'old',ids:['1','2']}
  assert.equal((await replacePlacementMedia(row,[{}],'local',()=>assert.fail(),()=>assert.fail())).state,'manual')
})
test('topic counts deduplicate simultaneous placements of the same article',()=>{
  assert.deepEqual(topicReport([{id:'1',title:'Ручьи!'}, {id:'1',title:'Ручьи'}, {id:'2',title:'ручьи'}]).map(r=>r[1]),[1,'2 материалов'])
})

test('media without captions and sources without a public URL survive archive import',async()=>{
  const data={type:'private_channel',id:543,messages:[{id:2,type:'message',date_unixtime:'1770000000',text:'',photo:'photos/photo_2.jpg'}]}
  const [telegram]=telegramArchive(data,{platform:'telegram~abc',external_id:'-100543'})
  assert.equal(telegram.text,'');assert.equal(telegram.attachments[0].path,'photos/photo_2.jpg')
  const message={recipient:{chat_id:-7,chat_type:'channel'},body:{mid:'a',attachments:[{type:'video'}]},timestamp:1770000000000,stat:{views:0}}
  const sameSecond=Array.from({length:100},(_,i)=>({...message,body:{...message.body,mid:'m'+i}}))
  const max=await archivePage('max','-7','local',1770000000000,async url=>{assert.equal(new URL(url).searchParams.get('from'),'1770000000000');return Response.json({messages:sameSecond})})
  assert.equal(max.items.length,100);assert.equal(max.items[0].url,null);assert.equal(max.items[0].statistics.views,0)
  assert.equal(max.overlapLimit,true);assert.equal(max.next,1769999999999)
})
test('telegram album edits retain each message ID and stop on partial failure',async()=>{
  const files=[{kind:'photo',name:'p.jpg',blob:new Blob(['mock']),caption:'один'},{kind:'video',name:'v.mp4',blob:new Blob(['mock']),caption:'два'}]
  const row={platform:'telegram',target:'-1001',receipt:'1',latest:'old',ids:['1','2']}
  const seen=[]
  const result=await replacePlacementMedia(row,files,'local',async(url,{body})=>{
    seen.push(body.get('message_id'))
    assert.ok(url.endsWith('/editMessageMedia'))
    const m=JSON.parse(body.get('media'))
    return Response.json({ok:true,result:{chat:{id:-1001},message_id:Number(body.get('message_id')),media_group_id:'album',[m.type]:{},caption:m.caption}})
  },async()=>true)
  assert.equal(result.state,'confirmed');assert.deepEqual(seen,['1','2'])
  let count=0
  const partial=await replacePlacementMedia(row,files,'local',async()=>{
    if(count++)throw Error('dropped')
    return Response.json({ok:true,result:{chat:{id:-1001},message_id:1,media_group_id:'album',photo:[{}],caption:'один'}})
  },async()=>true)
  assert.equal(partial.state,'unknown');assert.equal(partial.confirmed,1)
})
test('MAX lookup by known IDs cannot import a different target and recognizes legacy rights',async()=>{
  const {inspectChannel}=await import('../server/channel-access-check.mjs')
  const rights={};await inspectChannel('max','-7','test',reply({is_admin:true,user_id:1,permissions:['post_edit_delete_message','delete_message','edit_message']}),rights)
  assert.equal(rights.delivery,true);assert.equal(rights.edit,true);assert.equal(rights.withdraw,true)
  const result=await archivePage('max','-7','test',0,async url=>{
    assert.equal(new URL(url).searchParams.get('message_ids'),'one,two');assert.equal(new URL(url).searchParams.has('chat_id'),false)
    return Response.json({messages:['one','two','three'].map(mid=>({recipient:{chat_id:mid==='two'?-8:-7,chat_type:'channel'},body:{mid},timestamp:1770000000000}))})
  },['one','two'])
  assert.deepEqual(result.items.map(item=>item.externalId),['one'])
})
test('local archive folder uses relative paths and reuses the same uploaded original',async()=>{
  const {attachArchiveOriginals}=await import('../src/archive-originals.js')
  const rows=[{attachments:[{path:'photos/p.jpg'}]},{attachments:[{path:'photos/p.jpg'}]}],files=[{name:'p.jpg',webkitRelativePath:'Export/photos/p.jpg'}]
  let calls=0
  const n=await attachArchiveOriginals(rows,files,'parks',async file=>{assert.equal(file.name,'p.jpg');calls++;return {id:'asset'}},()=>{})
  assert.equal(calls,1);assert.equal(n,1);assert.deepEqual(rows.map(r=>r.assetIds),[['asset'],['asset']])
})
test('the metric dictionary covers editorial production, plan, balance and measured engagement',async()=>{
  const {metricDictionary}=await import('../src/metric-dictionary.js')
  assert.ok(metricDictionary.every(r=>r.length===4 && r.every(v=>v.trim())))
  assert.equal(new Set(metricDictionary.map(r=>r[0])).size,metricDictionary.length)
  for(const name of ['Средняя подготовка','Среднее согласование','Отклик по часам','Частота размещения','Исполнение плана','Распределение и матрица','Динамика показателя','Прирост аудитории'])
    assert.ok(metricDictionary.find(r=>r[0]===name),name)
})
