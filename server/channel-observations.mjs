import {readManagedSecret} from './managed-secrets.mjs'
import {channelEnvironment} from '../src/channel-address.js'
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
    const channels=(await db.execute(sql`SELECT c.* FROM channels c WHERE network IN ('telegram','vk','max')
      AND NOT EXISTS(SELECT 1 FROM channel_audience s WHERE s.channel_id=c.id AND s.observed_on=(now() AT TIME ZONE 'Europe/Moscow')::date)`)).rows
    for(const c of channels){
      const p=c.network.toUpperCase(),s=channelEnvironment(c.org_id,c.platform),token=readManagedSecret(env,p+'_TOKEN_'+s)
      if(!token || env['AUDIENCE_'+p+'_ENABLED_'+s]!=='true' || env[p+'_TARGET_'+s]!==c.external_id || !/^-?[1-9]\d*$/.test(c.external_id))continue
      let value
      try{value=await subscriberCount(c.network,c.external_id,token,request)}catch{continue}
      if(value===null)continue
      await db.execute(sql`INSERT INTO channel_audience(channel_id,observed_on,subscribers,source,origin)
        SELECT id,(now() AT TIME ZONE 'Europe/Moscow')::date,${value},${p+' API'},'api' FROM channels
        WHERE id=${c.id} AND platform=${c.platform} AND external_id=${c.external_id} ON CONFLICT DO NOTHING`)
    }
  })
  await boss.schedule(queue,'11 * * * *')
}

export {registerTelegramUpdates as registerTelegramObservation} from './telegram-updates.mjs'
