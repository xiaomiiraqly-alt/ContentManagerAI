import {telegramMessage} from './telegram-delivery.mjs'
export async function editTelegramAlbum(row,files,token,request,gate){
  const ids=row.ids?.length?row.ids:[row.receipt]
  if(files.length!==ids.length || !ids.every(id=>/^[1-9]\d*$/.test(id)) || new Set(ids).size!==ids.length)
    return {state:'manual',note:'Bot API не изменяет число элементов существующего альбома. Требуется сверка в канале.'}
  let confirmed=0,attempted=false,album
  try{
    for(const [i,file] of files.entries()){
      const caption=telegramMessage(file.caption??(i?'':row.latest??''))
      if(Array.from(caption.text).length>1024 || !await gate())return {state:confirmed?'unknown':'rejected',confirmed}
      const form=new FormData()
      form.set('chat_id',row.target);form.set('message_id',ids[i]);form.set('replacement',file.blob,file.name)
      form.set('media',JSON.stringify({type:file.kind,media:'attach://replacement',caption:caption.text,...(caption.entities?{caption_entities:caption.entities}:{})}))
      attempted=true
      const r=await request('https://api.telegram.org/bot'+token+'/editMessageMedia',{redirect:'error',signal:AbortSignal.timeout(20000),method:'POST',body:form}),b=await r.json()
      const m=b.result
      if(!r.ok||!b.ok)return {state:!confirmed && b.ok===false && b.error_code===r.status && r.status<500?'rejected':'unknown',confirmed}
      if(String(m?.chat?.id)!==row.target || String(m.message_id)!==String(ids[i]) || !m[file.kind] || (m.caption??'')!==caption.text ||
         ids.length>1 && (!m.media_group_id || album && m.media_group_id!==album))return {state:'unknown',confirmed}
      album=m.media_group_id;confirmed++;attempted=false
    }
    return {state:'confirmed',confirmed}
  }catch{return {state:attempted || confirmed?'unknown':'rejected',confirmed}}
}
