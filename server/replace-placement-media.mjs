import {uploadVkMedia,vkCall} from './vk-delivery.mjs'
import {uploadMaxMedia,maxMessage,readMaxResponse} from './max-delivery.mjs'
import {editTelegramAlbum} from './telegram-album-edit.mjs'
import {channelEdition} from './channel-edition.mjs'
import {plainText} from '../src/editor-data.js'
import {mediaDigest,maxMediaKey} from './delivery-receipt.mjs'
import {originalPlacementText} from './telegram-edits.mjs'

export async function replacePlacementMedia(row,files,token,request,gate){
  const options={redirect:'error',signal:AbortSignal.timeout(60000)}
  const text=row.latest??originalPlacementText(channelEdition(row.snapshot,row.channel_key,row.platform),row.platform)
  let attempted=false
  try{
    if(row.platform==='telegram')return editTelegramAlbum({...row,latest:text},files,token,request,gate)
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
    // A type match alone cannot establish that the platform assigned the uploaded object.
    if(!p.body.attachments.every((a,i)=>a.payload?.token && a.payload.token===attachments[i].payload.token))
      return {state:'unknown',note:'Макс подтвердил правку, но не вернул сопоставимые идентификаторы всех новых вложений. Сверьте оригиналы вручную.'}
    return {state:'confirmed',digest:mediaDigest(media)}
  }catch{return {state:attempted?'unknown':'rejected'}}
}
