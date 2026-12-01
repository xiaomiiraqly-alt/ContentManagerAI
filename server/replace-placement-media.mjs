import {uploadVkMedia,vkCall} from './vk-delivery.mjs'
import {uploadMaxMedia,maxMessage,readMaxResponse} from './max-delivery.mjs'
import {telegramMessage} from './telegram-delivery.mjs'
import {plainText} from '../src/editor-data.js'
import {mediaDigest,maxMediaKey} from './delivery-receipt.mjs'
import {originalPlacementText} from './telegram-edits.mjs'

export async function replacePlacementMedia(row,files,token,request,gate){
  const options={redirect:'error',signal:AbortSignal.timeout(60000)}
  const text=row.latest??originalPlacementText(row.snapshot,row.platform)
  let attempted=false
  try{
    if(row.platform==='telegram'){
      if(files.length!==1 || row.ids?.length>1)return {state:'manual'}
      const file=files[0],form=new FormData(),caption=telegramMessage(text)
      if(Array.from(caption.text).length>1024)return {state:'manual'}
      form.set('chat_id',row.target);form.set('message_id',row.receipt);form.set('replacement',file.blob,file.name)
      form.set('media',JSON.stringify({type:file.kind,media:'attach://replacement',caption:caption.text,...(caption.entities?{caption_entities:caption.entities}:{})}))
      if(!await gate())return {state:'rejected'}
      attempted=true
      const r=await request('https://api.telegram.org/bot'+token+'/editMessageMedia',{...options,method:'POST',body:form}),b=await r.json()
      const m=b.result
      return {state:r.ok && b.ok && String(m?.chat?.id)===row.target && String(m.message_id)===row.receipt && m[file.kind] && (m.caption??'')===caption.text?'confirmed':b.ok===false && b.error_code===r.status && r.status<500?'rejected':'unknown'}
    }
    if(row.platform==='vk'){
      const [owner,id]=row.receipt.split('_'),refs=[],call=(m,p)=>vkCall(request,token,m,p)
      for(const file of files)refs.push(await uploadVkMedia(file,owner.slice(1),call,request))
      if(!await gate())return {state:'rejected'}
      attempted=true
      const r=await call('wall.edit',{owner_id:owner,post_id:id,message:plainText(text),attachments:refs.map(a=>a.reference).join(',')})
      if(!r.ok||r.body.response?.post_id!==Number(id))return {state:r.body.error?'rejected':'unknown'}
      const check=await call('wall.getById',{posts:row.receipt})
      const p=check.body.response?.items?.find(a=>a.owner_id+'_'+a.id===row.receipt)
      const media=(p?.attachments??[]).map(a=>[a.type,a[a.type]?.owner_id+'_'+a[a.type]?.id])
      const digest=mediaDigest(refs.map(a=>[a.type,a.id]))
      return check.ok && !p?.is_deleted && p?.text===plainText(text) && mediaDigest(media)===digest?{state:'confirmed',digest}:{state:'unknown'}
    }
    const attachments=[]
    for(const file of files)attachments.push(await uploadMaxMedia(file,token,request,options.signal))
    if(!await gate())return {state:'rejected'}
    const url='https://platform-api2.max.ru/messages',headers={Authorization:token}
    attempted=true
    const saved=await request(url+'?message_id='+encodeURIComponent(row.receipt),{...options,method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({...maxMessage(text),attachments})})
    const b=await saved.json()
    if(!saved.ok || b.success!==true)return {state:b.success===false || (saved.status>=400 && saved.status<500 && b.code)?'rejected':'unknown'}
    const checked=await request(url+'/'+encodeURIComponent(row.receipt),{...options,headers}),p=await readMaxResponse(checked)
    const media=(p.body?.attachments??[]).map(maxMediaKey)
    if(!checked.ok || p.recipient?.chat_id!==row.target || p.body?.mid!==row.receipt || p.body.text!==plainText(text) ||
       media.length!==attachments.length || !media.every((a,i)=>a && a[0]===attachments[i].type))return {state:'unknown'}
    return {state:'confirmed',digest:mediaDigest(media)}
  }catch{return {state:attempted?'unknown':'rejected'}}
}
