import {z} from 'zod'
import {sql} from 'drizzle-orm'
import {vkCall} from './vk-delivery.mjs'
import {readMaxResponse} from './max-delivery.mjs'
import {archiveEntry,insertArchiveItems} from './archive-imports.mjs'

export async function archivePage(platform,target,token,cursor,request){
  if(platform==='vk'){
    const owner='-'+target.replace(/^-/,'')
    const result=await vkCall(request,token,'wall.get',{owner_id:owner,count:'100',filter:'owner',offset:String(cursor)})
    const items=result.body?.response?.items
    if(!result.ok || !Array.isArray(items))throw new Error()
    return {next:items.length===100?cursor+100:null,items:items.flatMap(p=>{
      if(String(p.owner_id)!==owner || !p.text?.trim() || p.is_deleted || !Number.isSafeInteger(p.id) || !Number.isSafeInteger(p.date))return []
      return [{externalId:owner+'_'+p.id,text:p.text,url:'https://vk.com/wall'+owner+'_'+p.id,publishedAt:new Date(p.date*1000).toISOString()}]
    })}
  }
  const query=new URLSearchParams({chat_id:target,count:'100',...(cursor?{to:String(cursor)}:{})})
  const res=await request('https://platform-api2.max.ru/messages?'+query,{headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!res.ok)throw new Error()
  const body=await readMaxResponse(res),messages=body.messages
  if(!Array.isArray(messages))throw new Error()
  const times=messages.map(m=>m.timestamp)
  if(!times.every(t=>Number.isSafeInteger(t)&&t>0))throw new Error()
  const oldest=Math.floor(Math.min(...times)/1000)
  return {next:messages.length===100 && oldest!==cursor?oldest:null,overlapLimit:messages.length===100 && oldest===cursor,items:messages.flatMap(m=>{
    if(m.recipient?.chat_id!==target || m.recipient.chat_type!=='channel' || !m.body?.text?.trim() || !m.body.mid || !/^https:\/\/max\.ru\//.test(m.url??''))return []
    return [{externalId:m.body.mid,text:m.body.text,url:m.url,publishedAt:new Date(m.timestamp).toISOString()}]
  })}
}

export function registerSocialArchive(app,db,user,editor,fail,env=process.env,request=fetch){
  app.post('/api/organizations/:id/archive/read-page',async req=>{
    const actor=await user(req),org=req.params.id
    const {channel,cursor}=z.object({channel:z.string(),cursor:z.number().int().min(0).max(9999999999).default(0)}).parse(req.body)
    async function access(tx){
      await editor(tx,actor,org)
      return (await tx.execute(sql`SELECT platform,external_id FROM channels WHERE id=${channel} AND org_id=${org} FOR SHARE`)).rows[0]
    }
    const cfg=await db.transaction(access)
    const prefix=cfg?.platform.toUpperCase(),suffix=org.toUpperCase(),token=env[prefix+'_TOKEN_'+suffix]
    if(!cfg || !['vk','max'].includes(cfg.platform) || !/^-?[1-9]\d*$/.test(cfg.external_id) || env[prefix+'_TARGET_'+suffix]!==cfg.external_id ||
       !token || env['ARCHIVE_'+prefix+'_ENABLED_'+suffix]!=='true')fail(409,'Чтение архива канала не настроено. Используйте импорт файла.')
    let page
    try{page=await archivePage(cfg.platform,cfg.external_id,token,cursor,request)
      page.items=z.array(archiveEntry).max(100).parse(page.items)}catch{fail(502,'Площадка не предоставила корректную страницу архива. Текущую позицию можно повторить.')}
    return db.transaction(async tx=>{
      const latest=await access(tx)
      if(latest?.platform!==cfg.platform || latest?.external_id!==cfg.external_id)fail(409,'Подключение канала изменилось.')
      return {...await insertArchiveItems(tx,actor.id,channel,page.items),next:page.next,overlapLimit:page.overlapLimit??false}
    })
  })
}
