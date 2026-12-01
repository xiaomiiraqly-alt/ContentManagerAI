import {createHash,timingSafeEqual} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {vkCall} from './vk-delivery.mjs'
import {readMaxResponse} from './max-delivery.mjs'

export async function subscriberCount(platform,target,token,request=fetch){
  const options={redirect:'error',signal:AbortSignal.timeout(15000)}
  let count
  if(platform==='vk'){
    const owner=target.replace(/^-/,'')
    const r=await vkCall(request,token,'groups.getById',{group_ids:owner,fields:'members_count'})
    const g=r.body?.response?.groups?.find(g=>String(g.id)===owner)
    if(r.ok)count=g?.members_count
  }else if(platform==='telegram'){
    const r=await request('https://api.telegram.org/bot'+token+'/getChatMemberCount?chat_id='+encodeURIComponent(target),options)
    const b=await r.json()
    if(r.ok && b.ok===true)count=b.result
  }else if(platform==='max'){
    const r=await request('https://platform-api2.max.ru/chats/'+encodeURIComponent(target),{...options,headers:{Authorization:token}})
    const b=await readMaxResponse(r)
    if(r.ok && b.chat_id===target && b.type==='channel')count=b.participants_count
  }
  return Number.isSafeInteger(count) && count>=0 && count<=2147483647?count:null
}

export async function registerAudienceWorker(boss,pool,env=process.env,request=fetch){
  const db=drizzle(pool),queue='channel-audience'
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    const channels=(await db.execute(sql`SELECT c.* FROM channels c WHERE platform IN ('telegram','vk','max')
      AND NOT EXISTS(SELECT 1 FROM channel_audience s WHERE s.channel_id=c.id AND s.observed_on=(now() AT TIME ZONE 'Europe/Moscow')::date)`)).rows
    for(const c of channels){
      const p=c.platform.toUpperCase(),s=c.org_id.toUpperCase(),token=env[p+'_TOKEN_'+s]
      if(!token || env['AUDIENCE_'+p+'_ENABLED_'+s]!=='true' || env[p+'_TARGET_'+s]!==c.external_id || !/^-?[1-9]\d*$/.test(c.external_id))continue
      let value
      try{value=await subscriberCount(c.platform,c.external_id,token,request)}catch{continue}
      if(value===null)continue
      await db.execute(sql`INSERT INTO channel_audience(channel_id,observed_on,subscribers,source,origin)
        SELECT id,(now() AT TIME ZONE 'Europe/Moscow')::date,${value},${p+' API'},'api' FROM channels
        WHERE id=${c.id} AND platform=${c.platform} AND external_id=${c.external_id} ON CONFLICT DO NOTHING`)
    }
  })
  await boss.schedule(queue,'11 * * * *')
}

const digest=s=>createHash('sha256').update(s).digest()
export function registerTelegramObservation(app,db,fail,env=process.env){
  app.post('/api/observations/telegram/:org',{bodyLimit:65536,config:{telegramObservation:true}},async req=>{
    const org=req.params.org,s=org.toUpperCase(),secret=env['TELEGRAM_OBSERVATION_SECRET_'+s],target=env['TELEGRAM_TARGET_'+s]
    const supplied=req.headers['x-telegram-bot-api-secret-token']
    if(!secret || secret.length<32 || !target || typeof supplied!=='string' || !timingSafeEqual(digest(secret),digest(supplied)))fail(403,'Недействительная подпись канала.')
    const m=req.body?.message_reaction_count
    if(!m || String(m.chat?.id)!==target || m.chat.type!=='channel')return {accepted:false}
    if(!Number.isSafeInteger(m.message_id)||m.message_id<=0||!Number.isSafeInteger(m.date)||m.date<=0||m.date*1000>Date.now()+60000 ||
      !Array.isArray(m.reactions) || !m.reactions.every(r=>Number.isSafeInteger(r.total_count)&&r.total_count>=0))fail(422,'Некорректное наблюдение.')
    const reactions=m.reactions.reduce((sum,r)=>sum+r.total_count,0)
    if(!Number.isSafeInteger(reactions))fail(422,'Некорректный счётчик.')
    const metrics={reactions,views:null,reach:null,comments:null,reposts:null}
    const result=await db.execute(sql`INSERT INTO placement_statistics(material_id,revision,channel_id,observed_at,source,origin,metrics)
      SELECT d.material_id,d.revision,c.id,to_timestamp(${m.date}), 'Telegram · message_reaction_count','api',${JSON.stringify(metrics)}::jsonb
      FROM channels c JOIN channel_deliveries d ON d.channel_id=c.id JOIN materials p ON p.id=d.material_id AND p.org_id=c.org_id
      WHERE c.org_id=${org} AND c.platform='telegram' AND c.external_id=${target} AND d.target=c.external_id AND d.state='sent'
        AND d.reconciled_at IS NULL AND d.external_id=${String(m.message_id)} AND jsonb_array_length(coalesce(d.message_ids,'[]'))<=1
        AND d.posted_at<=to_timestamp(${m.date}) ON CONFLICT DO NOTHING`)
    return {accepted:Boolean(result.rowCount)}
  })
}
