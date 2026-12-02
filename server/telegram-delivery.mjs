export function telegramMessage(source){
  const entities=[]
  let index=0,text=''
  for(const match of source.matchAll(/\*\*([^*\n]+)\*\*|_([^_\n]+)_/g)){
    text+=source.slice(index,match.index)
    const value=match[1] ?? match[2]
    entities.push({type:match[1]?'bold':'italic',offset:text.length,length:value.length})
    text+=value
    index=match.index+match[0].length
  }
  text+=source.slice(index)
  return entities.length?{text,entities}:{text}
}

function captionFields(caption){
  const {text,entities}=telegramMessage(caption)
  return entities?{caption:text,caption_entities:entities}:{caption:text}
}

function telegramRequest(target,source,attachments){
  if(!attachments?.length)return {method:'sendMessage',options:{
    headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:target,...telegramMessage(source)})}}
  const form=new FormData()
  form.set('chat_id',target)
  if(attachments.length===1){
    const [item]=attachments,fields=captionFields(item.caption)
    form.set(item.kind,item.blob,item.name)
    form.set('caption',fields.caption)
    if(fields.caption_entities)form.set('caption_entities',JSON.stringify(fields.caption_entities))
    return {method:{photo:'sendPhoto',video:'sendVideo',document:'sendDocument'}[item.kind],options:{body:form}}
  }
  const media=attachments.map((item,index)=>{
    const key=item.kind+index
    form.set(key,item.blob,item.name)
    return {type:item.kind,media:'attach://'+key,...captionFields(item.caption)}
  })
  form.set('media',JSON.stringify(media))
  return {method:'sendMediaGroup',options:{body:form}}
}

function hasExpectedMedia(message,kind){
  if(!kind)return true
  if(kind==='photo')return Array.isArray(message.photo) && message.photo.some(size=>size?.file_id)
  return Boolean(message[kind]?.file_id)
}

export async function telegramText(target,token,source,request=fetch,_jobId,attachments) {
  try {
    const {method,options}=telegramRequest(target,source,attachments)
    const response=await request('https://api.telegram.org/bot'+token+'/'+method,{
      ...options,method:'POST',redirect:'error',signal:AbortSignal.timeout(20000)
    })
    const body=await response.json()
    if(response.ok && body.ok===true){
      const album=method==='sendMediaGroup'
      const messages=album?(Array.isArray(body.result)?body.result:[]):[body.result]
      const valid=messages.filter((m,index)=>String(m?.chat?.id)===target &&
        hasExpectedMedia(m,attachments?.[index]?.kind) && Number.isSafeInteger(m.message_id) && m.message_id>0 &&
        Number.isSafeInteger(m.date) && m.date>0 && m.date<1e11)
      const ids=[...new Set(valid.map(m=>String(m.message_id)))]
      if(ids.length===(attachments?.length || 1) && messages.length===ids.length &&
        (!album || (valid[0].media_group_id && valid.every(m=>m.media_group_id===valid[0].media_group_id))))
        return {state:'sent',id:ids[0],at:new Date(valid[0].date*1000).toISOString(),...(album?{ids}:{})}
      if(album && ids.length)return {state:'unknown',ids,detail:'Получен неполный или противоречивый ответ. Сверьте все вложения группы'}
    }
    if(response.status>=400 && response.status<500 && body.ok===false && body.error_code===response.status)
      return {state:'failed',...(response.status===429?{retryAfter:Number(body.parameters?.retry_after)||60}:{}),detail:'Telegram отклонил запрос (код '+response.status+')'}
  } catch {}
  return {state:'unknown',detail:'Проверьте канал перед повторной отправкой'}
}