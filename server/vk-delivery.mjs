import {plainText} from '../src/editor-data.js'

function attachmentId(value){
  if(!Number.isSafeInteger(value?.owner_id) || !value.owner_id || !Number.isSafeInteger(value.id) || value.id<=0)
    throw new Error('Invalid attachment ID')
  return value.owner_id+'_'+value.id
}

export async function uploadVkMedia(file,group,call,request){
  const photo=file.kind==='photo'
  const video=file.kind==='video'
  const type=video?'video':photo?'photo':'doc'
  const server=video?await call('video.save',{group_id:group,name:file.name,wallpost:'0',is_private:'1'}):await call(photo?'photos.getWallUploadServer':'docs.getWallUploadServer',{group_id:group})
  if(!server.ok)throw new Error('Upload server unavailable')
  const url=new URL(server.body.response.upload_url)
  if(url.protocol!=='https:' || url.username || url.password || url.port || !/(^|\.)(vk\.com|vk\.ru|userapi\.com|vkuserphoto\.ru)$/.test(url.hostname))
    throw new Error('Invalid upload URL')
  const form=new FormData()
  form.append(video?'video_file':photo?'photo':'file',file.blob,file.name)
  const response=await request(url.href,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),body:form})
  if(!response.ok)throw new Error('Upload failed')
  const data=await response.json()
  if(video){
    const reservation=server.body.response
    if(String(reservation.owner_id)!=='-'+group || !Number.isSafeInteger(reservation.video_id) ||
      data.error || String(data.video_id)!==String(reservation.video_id) || String(data.owner_id)!==String(reservation.owner_id))
      throw new Error('Invalid video receipt')
    return attachmentReference('video',{...reservation,id:reservation.video_id})
  }
  let saved,value
  if(photo){
    if(!data.server || typeof data.photo!=='string' || !data.hash)throw new Error('Invalid photo receipt')
    saved=await call('photos.saveWallPhoto',{group_id:group,server:data.server,photo:data.photo,hash:data.hash})
    value=saved.body.response?.[0]
  }else{
    if(typeof data.file!=='string' || !data.file)throw new Error('Invalid file receipt')
    saved=await call('docs.save',{file:data.file,title:file.name})
    value=saved.body.response?.doc
  }
  if(!saved.ok || saved.body.error)throw new Error('Save failed')
  return attachmentReference(type,value)
}

export function attachmentReference(type,value){
  const id=attachmentId(value)
  if(value.access_key && !/^[a-zA-Z0-9_-]+$/.test(value.access_key))throw new Error('Invalid access key')
  return {type,id,reference:type+id+(value.access_key?'_'+value.access_key:'')}
}

export async function vkText(target,token,source,request=fetch,jobId,files=[],canPost=async()=>true){
  const group=target.replace(/^-/,'')
  const owner='-'+group
  const call=(method,params)=>vkCall(request,token,method,params)
  const attachments=[]
  try{
    for(const file of files)attachments.push(await uploadVkMedia(file,group,call,request))
    if(files.length && !await canPost())return {state:'cancelled',detail:'Разрешение на публикацию изменилось во время загрузки'}
  }catch{return {state:'failed',detail:'Не удалось подготовить вложения VK. Запись на стене не создана'}}
  let externalId
  try{
    const params={owner_id:owner,from_group:'1',message:plainText(source),guid:jobId}
    if(attachments.length)params.attachments=attachments.map(item=>item.reference).join(',')
    const created=await call('wall.post',params)
    const code=created.body.error?.error_code
    if(code===6)return {state:'failed',retryAfter:60,detail:'VK отклонил запрос из-за ограничения частоты'}
    if([5,7,15,100,214].includes(code))
      return {state:'failed',detail:'VK отклонил публикацию (код '+code+')'}
    const id=created.body.response?.post_id
    if(created.ok && Number.isSafeInteger(id) && id>0){
      externalId=owner+'_'+id
      const checked=await call('wall.getById',{posts:externalId})
      const post=checked.body.response?.items?.find(item=>String(item.owner_id)===owner && item.id===id)
      const matched=!attachments.length || (post?.attachments?.length===attachments.length && attachments.every(({type,id},index)=>{
        const item=post.attachments[index]
        return item.type===type && attachmentId(item[type])===id
      }))
      if(checked.ok && post && matched && !post.is_deleted && Number.isSafeInteger(post.date) && post.date>0 && post.date<1e11)
        return {state:'sent',...(attachments.length?{media:attachments.map(a=>[a.type,a.id])}:{}),id:externalId,at:new Date(post.date*1000).toISOString()}
    }
  }catch{}
  return {state:'unknown',id:externalId,detail:externalId?'VK вернул ID записи. Сверьте размещение, вложения и время в сообществе':'Проверьте стену сообщества перед повторной отправкой'}
}

export async function vkCall(request,token,method,params,timeout=20000){
  const response=await request('https://api.vk.com/method/'+method,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    body:new URLSearchParams({...params,access_token:token,v:'5.199'})
  })
  return {ok:response.ok,body:await response.json()}
}
