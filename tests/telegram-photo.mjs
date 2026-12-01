import {verifyMaxStatistics} from './max-statistics.mjs'
import {verifyVkStatistics} from './vk-statistics.mjs'
import {verifyMaxEdits} from './max-edits.mjs'
import {verifyVkEdits} from './vk-edits.mjs'
import {verifyCaptionEdit} from './telegram-edits.mjs'
import {vkMediaTransport,verifyVkFailureModes} from './vk-media-fixture.mjs'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {randomUUID} from 'node:crypto'
import {writeFile,readFile} from 'node:fs/promises'
import {scanPass} from '../server/scan-quarantine.mjs'
import sharp from 'sharp'
import {publishBytes} from '../server/publication-copy.mjs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {deliverText} from '../server/text-delivery.mjs'

export async function verifyTelegramPhoto(page,url,secret,fileRoot,png){
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret}),db=drizzle(pool)
  const headers={'x-editor-request':'1'},config={channel:'parks-telegram',target:'-100111',token:'test',fileRoot}
  const upload=await page.request.post(url+'/api/assets',{headers,data:{org:'parks',name:'forest.png',base64:png.toString('base64')}})
  assert.equal(upload.status(),200)
  const asset=await upload.json()
  async function scanFixtures(...allowed){
    await scanPass(pool,fileRoot,async path=>{
      const content=await readFile(path)
      return allowed.some(bytes=>bytes.equals(content))?'clean':'rejected'
    })
  }
  async function approve(path,status=200){
    const response=await page.request.post(path+'/workflow',{headers,data:{kind:'approve',revision:1}})
    assert.equal(response.status(),status,await response.text())
    if(status===409)assert.match(await response.text(),/Дождитесь проверки вложения/)
  }
  async function queue(title,fields,approvalStatus=200){
    const path=url+'/api/posts/'+randomUUID()
    const saved=await page.request.put(path,{headers,data:{title,organization:'parks',platforms:['telegram'],status:'review',date:'',
      body:'Фото леса',versions:{telegram:'**Лес** сегодня'},...fields}})
    assert.equal(saved.status(),200)
    await approve(path,approvalStatus)
    if(approvalStatus===409){
      assert.deepEqual(await (await page.request.get(path+'/deliveries')).json(),[])
      return path
    }
    assert.equal((await page.request.post(path+'/deliveries',{headers,data:{channel:config.channel,revision:1}})).status(),200)
    return path
  }
  const offered=async path=>(await (await page.request.get(path+'/deliveries')).json())[0]
  let calls=0
  async function accept(endpoint,options){
    calls++
    assert.equal(endpoint,'https://api.telegram.org/bottest/sendPhoto')
    const form=options.body
    assert.ok(form instanceof FormData)
    assert.equal(form.get('chat_id'),config.target)
    assert.equal(form.get('caption'),'Лес сегодня\n\nУтро')
    assert.deepEqual(JSON.parse(form.get('caption_entities')),[{type:'bold',offset:0,length:3}])
    const file=form.get('photo')
    assert.equal(file.name,'forest.png')
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),png)
    return Response.json({ok:true,result:{message_id:89,chat:{id:-100111},date:1796100000,photo:[{file_id:'test-photo'}]}})
  }
  try{
    const original={imageAssetId:asset.id}
    const deniedBytes=await page.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=2;canvas.height=2
      canvas.getContext('2d').fillRect(0,0,1,1)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    assert.ok(!png.equals(Buffer.from(deniedBytes,'base64')))
    const deniedUpload=await page.request.post(url+'/api/assets',{headers,data:{org:'parks',name:'denied.png',base64:deniedBytes}})
    assert.equal(deniedUpload.status(),200)
    const deniedAsset=await deniedUpload.json()
    await queue('Фото на проверке',original,409)
    const denied=await queue('Отклонённое фото',{imageAssetId:deniedAsset.id},409)
    await scanFixtures(png)
    assert.equal((await (await page.request.get(url+'/api/assets/'+deniedAsset.id)).json()).state,'rejected')
    await approve(denied,409)
    assert.equal((await page.request.post(denied+'/deliveries',{headers,data:{channel:config.channel,revision:1}})).status(),409)
    assert.equal((await page.request.get(url+'/api/assets/'+deniedAsset.id+'/download')).status(),409)
    assert.deepEqual(await (await page.request.get(denied+'/deliveries')).json(),[])
    assert.equal(calls,0)
    const accepted=await queue('Согласованное фото',{channelFiles:{telegram:[{id:asset.id,name:'forest.png',caption:'Утро'}]}})
    await deliverText(db,'telegram',config,accept)
    assert.equal((await offered(accepted)).external_id,'89')
    const jpeg64=await page.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1])
    const jpeg=await sharp(Buffer.from(jpeg64,'base64')).withExif({IFD0:{Artist:'Private fixture'}}).jpeg().toBuffer()
    const publishedJpeg=(await publishBytes(jpeg,'second.jpg')).bytes
    assert.ok((await sharp(jpeg).metadata()).exif)
    assert.equal((await sharp(publishedJpeg).metadata()).exif,undefined)
    const uploaded=await page.request.post(url+'/api/assets',{headers,data:{org:'parks',name:'second.jpg',base64:jpeg.toString('base64')}})
    assert.equal(uploaded.status(),200)
    const second=await uploaded.json()
    const album={...original,channelFiles:{telegram:[{id:second.id,name:'second.jpg',caption:'_Второй кадр_'}]}}
    await queue('Альбом на проверке',album,409)
    assert.equal(calls,1)
    await scanFixtures(jpeg)
    let albumCalls=0
    const albumResponse=async(endpoint,options)=>{
      albumCalls++
      assert.equal(endpoint,'https://api.telegram.org/bottest/sendMediaGroup')
      const form=options.body
      const media=JSON.parse(form.get('media'))
      assert.deepEqual(media,[
        {type:'photo',media:'attach://photo0',caption:'Лес сегодня',caption_entities:[{type:'bold',offset:0,length:3}]},
        {type:'photo',media:'attach://photo1',caption:'Второй кадр',caption_entities:[{type:'italic',offset:0,length:'Второй кадр'.length}]}])
      assert.deepEqual(Buffer.from(await form.get('photo0').arrayBuffer()),png)
      assert.deepEqual(Buffer.from(await form.get('photo1').arrayBuffer()),publishedJpeg)
      const ids=albumCalls===1?[201,202]:[301]
      return Response.json({ok:true,result:ids.map(message_id=>({message_id,date:1796100000,chat:{id:-100111},
        media_group_id:'test-group',photo:[{file_id:'photo-'+message_id}]}))})
    }
    const group=await queue('Альбом редакции',album)
    await deliverText(db,'telegram',config,albumResponse)
    assert.equal((await offered(group)).state,'sent')
    assert.deepEqual((await offered(group)).message_ids,['201','202'])
    const uncertain=await queue('Альбом на сверке',album)
    await deliverText(db,'telegram',config,albumResponse)
    await deliverText(db,'telegram',config,albumResponse)
    assert.equal(albumCalls,2)
    assert.equal((await offered(uncertain)).state,'unknown')
    assert.deepEqual((await offered(uncertain)).message_ids,['301'])
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «Альбом редакции»'}).click()
    await page.getByText('Очередь доставки',{exact:true}).click()
    await page.getByText(/ID сообщений: 201, 202/).waitFor()
    await page.getByText('Подписи вложений Telegram · 2').click()
    await page.getByText('2. second.jpg',{exact:true}).filter({visible:true}).waitFor()
    const mp4=await page.evaluate(async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=64;canvas.height=64
      const ctx=canvas.getContext('2d'),stream=canvas.captureStream(10)
      const recorder=new MediaRecorder(stream,{mimeType:'video/mp4'})
      const chunks=[]
      recorder.ondataavailable=event=>chunks.push(event.data)
      const finished=new Promise(resolve=>{recorder.onstop=resolve})
      recorder.start()
      for(const color of ['red','green','blue']){
        ctx.fillStyle=color;ctx.fillRect(0,0,64,64)
        await new Promise(resolve=>setTimeout(resolve,150))
      }
      recorder.stop();await finished
      stream.getTracks().forEach(track=>track.stop())
      const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer())
      return btoa(String.fromCharCode(...bytes))
    })
    async function cleanFixture(name,base64){
      const response=await page.request.post(url+'/api/assets',{headers,data:{org:'parks',name,base64}})
      assert.equal(response.status(),200)
      const {id}=await response.json()
      await scanFixtures(Buffer.from(base64,'base64'))
      return {id,name,caption:'Подпись'}
    }
    const documentBytes=Buffer.from('Сведения для публикации','utf8')
    const doc=await cleanFixture('notes.txt',documentBytes.toString('base64'))
    const video=await cleanFixture('report.mp4',mp4)
    for(const [kind,file,bytes,method,messageId] of [
      ['video',video,Buffer.from(mp4,'base64'),'sendVideo',501],
      ['document',doc,documentBytes,'sendDocument',502]
    ]){
      const path=await queue('Материал '+file.name,{channelFiles:{telegram:[file]}})
      const result=await deliverText(db,'telegram',config,async(endpoint,options)=>{
        assert.ok(endpoint.endsWith('/'+method))
        assert.deepEqual(Buffer.from(await options.body.get(kind).arrayBuffer()),bytes)
        assert.equal(options.body.get('caption'),'Лес сегодня\n\nПодпись')
        assert.equal(options.body.get(kind).name,file.name)
        return Response.json({ok:true,result:{message_id:messageId,chat:{id:-100111},date:1796100000,[kind]:{file_id:'fixture'}}})
      })
      assert.equal(result.state,'sent')
      assert.equal((await offered(path)).external_id,String(messageId))
    }
    const maxConfig={channel:'parks-max',target:'-23456',token:'test-max',fileRoot}
    async function queueMax(title,files,common={}){
      const path=url+'/api/posts/'+randomUUID()
      const saved=await page.request.put(path,{headers,data:{title,organization:'parks',platforms:['max'],status:'review',date:'',
        body:'Макс',versions:{max:'**Отчёт**'},channelFiles:{max:files},...common}})
      assert.equal(saved.status(),200)
      assert.equal((await page.request.post(path+'/workflow',{headers,data:{kind:'approve',revision:1}})).status(),200)
      assert.equal((await page.request.post(path+'/deliveries',{headers,data:{channel:maxConfig.channel,revision:1}})).status(),200)
      return path
    }
    const maxPost=await queueMax('Фоторепортаж в Макс',[video],original)
    const expected={image:png,video:Buffer.from(mp4,'base64'),file:documentBytes}
    let postCount=0,nextTypes=['image','video']
    const transport=async(endpoint,options)=>{
      const url=new URL(endpoint)
      if(url.pathname==='/uploads'){
        const type=url.searchParams.get('type')
        assert.equal(options.headers.Authorization,'test-max')
        const host={image:'iu.oneme.ru',video:'omub.okcdn.ru',file:'fu.oneme.ru'}[type]
        return Response.json({url:'https://'+host+'/upload/'+type,token:'video-token'})
      }
      if(url.pathname.startsWith('/upload/')){
        const type=url.pathname.split('/').pop()
        assert.deepEqual(Buffer.from(await options.body.get('data').arrayBuffer()),expected[type])
        if(type==='video')return new Response('<retval>1</retval>')
        if(type==='image')return Response.json({photos:{1:{token:'image-token'}}})
        return Response.json({token:'file-token'})
      }
      assert.equal(endpoint,'https://platform-api2.max.ru/messages?chat_id=-23456')
      const body=JSON.parse(options.body)
      assert.equal(body.text,'<b>Отчёт</b>\n\nПодпись')
      assert.deepEqual(body.attachments,nextTypes.map(type=>({type,payload:{token:type+'-token'}})))
      postCount++
      return Response.json({message:{recipient:{chat_id:-23456,chat_type:'channel'},timestamp:1796100000000,
        body:{mid:'mid.media.'+postCount,attachments:body.attachments}}})
    }
    await deliverText(db,'max',maxConfig,transport)
    assert.equal((await offered(maxPost)).external_id,'mid.media.1')
    const maxDoc=await queueMax('Документ в Макс',[doc])
    nextTypes=['file']
    await deliverText(db,'max',maxConfig,transport)
    assert.equal((await offered(maxDoc)).state,'sent')
    const paused=await queueMax('Пауза при загрузке Макс',[doc])
    await deliverText(db,'max',maxConfig,async(endpoint,options)=>{
      const response=await transport(endpoint,options)
      if(endpoint.startsWith('https://fu.oneme.ru/'))await pool.query('UPDATE delivery_control SET paused=true')
      return response
    })
    assert.equal((await offered(paused)).state,'cancelled')
    assert.equal(postCount,2)
    await pool.query('UPDATE delivery_control SET paused=false')
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «Фоторепортаж в Макс»'}).click()
    await page.getByText('Очередь доставки',{exact:true}).click()
    assert.equal(await page.locator('.network-copy').innerText(),'Отчёт\n\nПодпись')
    await page.getByText('· ID mid.media.1',{exact:true}).waitFor()
    await verifyMaxEdits(page,maxPost,db,pool)
    await verifyMaxStatistics(page,maxPost,pool)
    const vkConfig={channel:'parks-vk',target:'23457',token:'test-vk',fileRoot}
    const vkPath=url+'/api/posts/'+randomUUID()
    const vkSaved=await page.request.put(vkPath,{headers,data:{title:'Фото и документ VK',organization:'parks',platforms:['vk'],
      status:'review',date:'',body:'Отчёт',...original,channelFiles:{vk:[doc]}}})
    assert.equal(vkSaved.status(),200)
    assert.equal((await page.request.post(vkPath+'/workflow',{headers,data:{kind:'approve',revision:1}})).status(),200)
    assert.equal((await page.request.post(vkPath+'/deliveries',{headers,data:{channel:vkConfig.channel,revision:1}})).status(),200)
    await deliverText(db,'vk',vkConfig,vkMediaTransport(png,documentBytes).request)
    assert.equal((await offered(vkPath)).external_id,'-23457_71')
    assert.equal((await offered(vkPath)).state,'sent')
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «Фото и документ VK»'}).click()
    await page.getByText('Очередь доставки',{exact:true}).click()
    assert.match(await page.locator('.network-copy').innerText(),/Отчёт\s+Подпись/)
    await page.getByText('· ID -23457_71',{exact:true}).waitFor()
    await verifyVkEdits(page,vkPath,db,pool)
    await verifyVkStatistics(page,vkPath,pool)
    await verifyVkFailureModes()
    const incompatible=await queue('Документ и видео',{channelFiles:{telegram:[video,doc]}})
    await deliverText(db,'telegram',config,accept)
    assert.equal((await offered(incompatible)).state,'manual')
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «Материал report.mp4»'}).click()
    await page.getByText('Очередь доставки',{exact:true}).click()
    await page.getByText('· ID 501',{exact:true}).waitFor()
    const changed=await queue('Изменённый оригинал',original)
    await writeFile(join(fileRoot,asset.id),Buffer.alloc(png.length))
    await deliverText(db,'telegram',config,accept)
    assert.equal((await offered(changed)).detail,'Оригинал отличается от согласованной версии')
    assert.equal(calls,1)
    await page.goto(url)
    await page.getByRole('button',{name:'Открыть пост «Согласованное фото»'}).click()
    await page.getByText(/17 \/ 1024 для подписи/).waitFor()
    await page.getByText('Очередь доставки',{exact:true}).click()
    await page.getByText('· ID 89',{exact:true}).waitFor()
    await verifyCaptionEdit(page,accepted,db,pool)
  }finally{await closePool()}
}
