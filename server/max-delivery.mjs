import {maxMediaKey} from './delivery-receipt.mjs'
function formattedHtml(source){
  const escaped=source.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return escaped.replace(/\*\*([^*\n]+)\*\*|_([^_\n]+)_/g,(_,bold,italic)=>
    bold===undefined?'<i>'+italic+'</i>':'<b>'+bold+'</b>')
}

export function maxMessage(source){
  const text=formattedHtml(source)
  if(text===source || !/<[bi]>/.test(text))return {text:source}
  return {text,format:'html'}
}

const uploadHosts=new Set(['iu.oneme.ru','fu.oneme.ru','omu.okcdn.ru','omub.okcdn.ru'])
const maxTypes={photo:'image',video:'video',document:'file'}

export async function uploadMaxMedia(item,token,request,signal){
  const type=maxTypes[item.kind]
  const ticket=await request('https://platform-api2.max.ru/uploads?type='+type,{
    method:'POST',redirect:'error',signal,headers:{Authorization:token}
  })
  if(!ticket.ok)throw new Error()
  const descriptor=await ticket.json(),url=new URL(descriptor.url)
  if(url.protocol!=='https:' || !uploadHosts.has(url.hostname) || url.port || url.username || url.password)throw new Error()
  const form=new FormData()
  form.set('data',item.blob,item.name)
  const uploaded=await request(url.href,{method:'POST',redirect:'error',signal,body:form,
    ...(url.hostname==='iu.oneme.ru'?{headers:{Authorization:token}}:{})})
  if(!uploaded.ok)throw new Error()
  let mediaToken
  if(type==='video'){
    if(!/<retval>1<\/retval>/.test(await uploaded.text()))throw new Error()
    mediaToken=descriptor.token
  }else{
    const body=await uploaded.json()
    mediaToken=type==='file'?body.token:Object.values(body.photos ?? {})[0]?.token
  }
  if(typeof mediaToken!=='string' || !mediaToken.length)throw new Error()
  return {type,payload:{token:mediaToken}}
}

export async function maxText(target,token,source,request=fetch,_jobId,files,canPost){
  const payload=maxMessage(source)
  if(files?.length){
    const attachments=[],signal=AbortSignal.timeout(60000)
    try{
      for(const file of files)attachments.push(await uploadMaxMedia(file,token,request,signal))

    }catch{return {state:'failed',detail:'Не удалось подготовить вложения Макс. Сообщение не отправлено'}}
    payload.attachments=attachments
  }
  const deadline=AbortSignal.timeout(45000)
  for(const wait of [0,1000,2000]){
    if(wait)await new Promise(resolve=>setTimeout(resolve,wait))
    if(files?.length && canPost){
      try{
        if(!await canPost())return {state:'cancelled',detail:'Отправка остановлена до создания сообщения'}
      }catch{return {state:'failed',detail:'Не удалось проверить разрешение на отправку'}}
    }
    const result=await postMessage(target,token,payload,request,deadline)
    if(result.state!=='processing')return result
  }
  return {state:'failed',detail:'Макс ещё обрабатывает вложение. Повторите постановку позднее'}
}

async function postMessage(target,token,payload,request,deadline){
  try{
    const response=await request('https://platform-api2.max.ru/messages?chat_id='+encodeURIComponent(target),{
      method:'POST',redirect:'error',signal:AbortSignal.any([deadline,AbortSignal.timeout(20000)]),
      headers:{Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(payload)
    })
    const body=await readMaxResponse(response)
    const message=body.message
    if(response.ok && message?.recipient?.chat_type==='channel' &&
       message.recipient.chat_id===target &&
       typeof message.body?.mid==='string' && message.body.mid.trim() &&
       Number.isSafeInteger(message.timestamp) && message.timestamp>0){
      if(payload.attachments && (message.body.attachments?.length!==payload.attachments.length ||
        payload.attachments.some((file,i)=>message.body.attachments[i]?.type!==file.type)))
        return {state:'unknown',id:message.body.mid,detail:'Макс вернул ID сообщения. Сверьте состав вложений'}
      return {state:'sent',...(payload.attachments && message.body.attachments.every(a=>maxMediaKey(a))?{media:message.body.attachments.map(maxMediaKey)}:{}),...(/^https:\/\/max\.ru\/[^\s]+$/.test(message.url??'')?{url:message.url}:{}),id:message.body.mid,at:new Date(message.timestamp).toISOString()}
    }
    if(payload.attachments && response.status>=400 && response.status<500 && body.code==='attachment.not.ready')return {state:'processing'}
    if(response.status>=400 && response.status<500 && typeof body.code==='string' && body.code)
      return {state:'failed',...(response.status===429?{retryAfter:60}:{}),detail:'Макс отклонил запрос (код '+response.status+')'}
  }catch{}
  return {state:'unknown',detail:'Проверьте канал перед повторной отправкой'}
}

export async function readMaxResponse(response){
  // Read int64 identifiers before JavaScript rounds the numeric token.
  return JSON.parse(await response.text(),(key,value,context)=>
    ['chat_id','photo_id','video_id','file_id'].includes(key) && typeof value==='number'?context.source:value)
}
