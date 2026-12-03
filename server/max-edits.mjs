import {readChannelConnection} from './managed-secrets.mjs'
import {channelEnvironment} from '../src/channel-address.js'
import {maxMessage,readMaxResponse} from './max-delivery.mjs'
import {telegramMessage} from './telegram-delivery.mjs'

export function maxEditToken(row,env){
  const suffix=channelEnvironment(row.org_id,row.channel_key??row.platform)
  const {token,target}=readChannelConnection(env,'MAX',suffix)
  if(env['EDIT_MAX_ENABLED_'+suffix]!=='true' || target!==row.target ||
     !/^-?[1-9]\d*$/.test(row.target) || typeof row.message_id!=='string' ||
     !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(row.message_id))return null
  return token || null
}

function matchesText(body,source){
  const expected=telegramMessage(source)
  const styles=body.markup ?? [],entities=expected.entities ?? []
  return body.text===expected.text && styles.length===entities.length && entities.every((e,i)=>
    styles[i].type===(e.type==='bold'?'strong':'emphasized') && styles[i].from===e.offset && styles[i].length===e.length)
}

export async function editMaxMessage(job,request){
  const base='https://platform-api2.max.ru/messages',id=encodeURIComponent(job.receipt)
  const headers={Authorization:job.token}
  async function read(){
    const response=await request(base+'/'+id,{headers,redirect:'error',signal:AbortSignal.timeout(15000)})
    const message=await readMaxResponse(response)
    if(!response.ok || message.recipient?.chat_type!=='channel' || message.recipient.chat_id!==job.target ||
      message.body?.mid!==job.receipt || message.link)throw new Error('Unconfirmed message')
    const attachments=(message.body.attachments ?? []).map(({type,payload})=>{
      const identity=payload?.photo_id ?? payload?.video_id ?? payload?.file_id ?? payload?.token
      if(!['image','video','file'].includes(type) || typeof identity!=='string' || !identity)throw new Error('Unknown attachment')
      return [type,identity]
    })
    return {body:message.body,attachments}
  }
  let attempted=false
  try{
    const before=await read()
    if(!matchesText(before.body,job.previous))return 'rejected'
    attempted=true
    const response=await request(base+'?message_id='+id,{method:'PUT',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(maxMessage(job.body))})
    const result=await response.json()
    if(result.success===false || (response.status>=400 && response.status<500 && result.code))return 'rejected'
    if(!response.ok || result.success!==true)return 'unknown'
    const after=await read()
    return matchesText(after.body,job.body) && JSON.stringify(after.attachments)===JSON.stringify(before.attachments)?'confirmed':'unknown'
  }catch{return attempted?'unknown':'rejected'}
}
