import {readChannelConnection} from './managed-secrets.mjs'
import {channelEnvironment} from '../src/channel-address.js'
import {plainText} from '../src/editor-data.js'
import {vkCall,attachmentReference} from './vk-delivery.mjs'

export function vkEditToken(row,env){
  const suffix=channelEnvironment(row.org_id,row.channel_key??row.platform)
  const {token,target}=readChannelConnection(env,'VK',suffix)
  if(env['EDIT_VK_ENABLED_'+suffix]!=='true' || target!==row.target ||
    !/^-?[1-9]\d*$/.test(row.target) || !/^-[1-9]\d*_[1-9]\d*$/.test(row.message_id))return null
  const [owner,id]=row.message_id.split('_')
  if(owner!=='-'+row.target.replace(/^-/,'') || !Number.isSafeInteger(Number(id)))return null
  return token || null
}

export async function editVkWall(job,request){
  const [owner,id]=job.receipt.split('_')
  const call=(method,params)=>vkCall(request,job.token,method,params,15000)
  async function read(){
    const result=await call('wall.getById',{posts:job.receipt})
    const post=result.body.response?.items?.find(p=>String(p.owner_id)===owner && p.id===Number(id))
    if(!result.ok || !post || post.is_deleted || post.copy_history?.length || post.geo)throw new Error('Unsupported post')
    const attachments=(post.attachments ?? []).map(item=>{
      if(!['photo','video','doc'].includes(item.type))throw new Error('Unsupported attachment')
      return attachmentReference(item.type,item[item.type])
    })
    return {text:post.text,attachments}
  }
  let attempted=false
  try{
    const before=await read()
    if(before.text!==plainText(job.previous))return 'rejected'
    const message=plainText(job.body),params={owner_id:owner,post_id:id,message}
    if(before.attachments.length)params.attachments=before.attachments.map(item=>item.reference).join(',')
    attempted=true
    const saved=await call('wall.edit',params)
    if([5,7,15,100,214].includes(saved.body.error?.error_code))return 'rejected'
    if(!saved.ok || saved.body.response?.post_id!==Number(id))return 'unknown'
    const after=await read()
    if(after.text!==message || after.attachments.length!==before.attachments.length)return 'unknown'
    return after.attachments.every((item,i)=>item.type===before.attachments[i].type && item.id===before.attachments[i].id)?'confirmed':'unknown'
  }catch{return attempted?'unknown':'rejected'}
}
