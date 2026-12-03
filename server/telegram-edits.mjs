import {readChannelConnection} from './managed-secrets.mjs'
import {channelEnvironment} from '../src/channel-address.js'
import {publicationText,telegramCaption,effectivePlatformFiles} from '../src/editor-data.js'
import {telegramMessage} from './telegram-delivery.mjs'

export function telegramEditMode(post){
  const count=effectivePlatformFiles(post,'telegram').length+Number(Boolean(post.image && !post.imageAssetId))
  if(count>1 || (post.image && !post.imageAssetId))return 'manual'
  return count?'caption':'text'
}

export function originalPlacementText(post,platform){
  const text=publicationText(post,platform)
  if(platform==='telegram' && telegramEditMode(post)==='caption')
    return telegramCaption(text,effectivePlatformFiles(post,'telegram')[0]?.caption)
  return text
}

function editConfig(row,env){
  const suffix=channelEnvironment(row.org_id,row.channel_key??row.platform)
  const {token,target}=readChannelConnection(env,'TELEGRAM',suffix)
  if(row.platform!=='telegram' || env['EDIT_TELEGRAM_ENABLED_'+suffix]!=='true' ||
    target!==row.target || !/^-100\d+$/.test(row.target) ||
    !/^[1-9]\d*$/.test(row.message_id) || !Number.isSafeInteger(Number(row.message_id)) ||
    telegramEditMode(row.snapshot)==='manual')return null
  return token || null
}

export function canEditTelegram(row,env){
  return !row.paused && Boolean(editConfig(row,env))
}

export function prepareTelegramEdit(row,body,env,fail){
  const message=telegramMessage(body)
  const caption=telegramEditMode(row.snapshot)==='caption'
  const limit=caption?1024:4096
  if(Array.from(message.text).length>limit)fail(422,'Сократите текст до '+limit+' символов')
  const content=caption?{caption:message.text,caption_entities:message.entities}:message
  return {caption,token:editConfig(row,env),payload:{chat_id:row.target,message_id:Number(row.message_id),...content}}
}

export async function editTelegramMessage(job,request){
  let state='unknown'
  try{
    const response=await request('https://api.telegram.org/bot'+job.token+(job.caption?'/editMessageCaption':'/editMessageText'),{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json'},
      body:JSON.stringify(job.payload)
    })
    const body=await response.json(),message=body.result
    if(body.ok===false && [400,401,403,429].includes(body.error_code))state='rejected'
    const field=job.caption?'caption':'text',entities=job.caption?'caption_entities':'entities'
    const hasMedia=message?.photo?.some(size=>size.file_id) || message?.video?.file_id || message?.document?.file_id
    if(response.ok && (!job.caption || hasMedia) && body.ok===true && String(message?.chat?.id)===job.payload.chat_id &&
      message.message_id===job.payload.message_id && message[field]===job.payload[field]){
      const styles=(message[entities] ?? []).filter(e=>['bold','italic'].includes(e.type))
      const expected=job.payload[entities] ?? []
      if(styles.length===expected.length && expected.every((e,i)=>['type','offset','length'].every(k=>styles[i][k]===e[k])))state='confirmed'
    }
  }catch{}
  return state
}
