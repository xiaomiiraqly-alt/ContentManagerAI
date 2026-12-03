import {readChannelConnection} from './managed-secrets.mjs'
import {channelEdition} from './channel-edition.mjs'
import {channelEnvironment} from '../src/channel-address.js'
import {replacePlacementMedia} from './replace-placement-media.mjs'
import {prepareDeliveryMedia} from './delivery-media.mjs'
import {randomUUID} from 'node:crypto'
import {assertCurrentPublication,ensurePublicationAllowed} from './data-policy.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {drizzle} from 'drizzle-orm/node-postgres'
import {plainText,publicationText} from '../src/editor-data.js'
import {vkCall} from './vk-delivery.mjs'
import {readMaxResponse} from './max-delivery.mjs'
import {originalPlacementText} from './telegram-edits.mjs'

import {mediaDigest,maxMediaKey} from './delivery-receipt.mjs'

const options={redirect:'error'}
function config(row,operation,env){
  const p=row.platform.toUpperCase(),s=channelEnvironment(row.org_id,row.channel_key??row.platform)
  const {token,target}=readChannelConnection(env,p,s)
  if(env[operation+'_'+p+'_ENABLED_'+s]!=='true' || target!==row.target || !row.receipt)return null
  if(row.platform==='telegram' && (!/^-100\d+$/.test(row.target)||!/^\d+$/.test(row.receipt)))return null
  if(row.platform==='max' && (!/^-?[1-9]\d*$/.test(row.target)||!/^[\w.-]+$/.test(row.receipt)))return null
  if(row.platform==='vk' && (!/^-?[1-9]\d*$/.test(row.target)||!new RegExp('^-'+row.target.replace(/^-/,'')+'_[1-9][0-9]*$').test(row.receipt)))return null
  return token
}
export async function inspectPlacement(row,token,request=fetch){
  const text=plainText(row.latest??originalPlacementText(channelEdition(row.snapshot,row.channel_key,row.platform),row.platform))
  try{
    let observed,media
    if(row.platform==='vk'){
      const r=await vkCall(request,token,'wall.getById',{posts:row.receipt})
      if(!r.ok||r.body.error||!Array.isArray(r.body.response?.items))return 'unavailable'
      const p=r.body.response.items.find(p=>p.owner_id+'_'+p.id===row.receipt)
      if(!p||p.is_deleted)return 'unavailable'
      observed=p.text;media=(p.attachments??[]).map(a=>[a.type,String(a[a.type]?.owner_id)+'_'+a[a.type]?.id])
    }else if(row.platform==='max'){
      const r=await request('https://platform-api2.max.ru/messages/'+encodeURIComponent(row.receipt),{...options,headers:{Authorization:token},signal:AbortSignal.timeout(15000)})
      if(!r.ok)return 'unavailable'
      const p=await readMaxResponse(r)
      if(p.recipient?.chat_id!==row.target||p.recipient.chat_type!=='channel'||p.body?.mid!==row.receipt)return 'unavailable'
      observed=p.body.text??'';media=(p.body.attachments??[]).map(maxMediaKey)
    }else return 'unavailable'
    if(observed!==text)return 'different'
    if(row.media_digest)return mediaDigest(media)===row.media_digest?'matching':'different'
    return media.length || row.snapshot.image || row.snapshot.imageAssetId || row.snapshot.channelFiles?.[row.channel_key??row.platform]?.length?'unavailable':'matching'
  }catch{return 'unavailable'}
}
export async function withdrawPlacement(row,token,request=fetch,gate=async()=>true){
  try{
    if(row.platform==='telegram'){
      if((row.ids?.length??0)>1)return 'manual'
      if(!await gate())return 'rejected'
      const r=await request('https://api.telegram.org/bot'+token+'/deleteMessage',{...options,method:'POST',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:row.target,message_id:Number(row.receipt)})})
      const b=await r.json()
      return r.ok && b.ok && b.result===true?'confirmed':b.ok===false && b.error_code===r.status && r.status<500?'rejected':'unknown'
    }
    if(await inspectPlacement(row,token,request)!=='matching')return 'manual'
    if(!await gate())return 'rejected'
    if(row.platform==='vk'){
      const [owner,id]=row.receipt.split('_'),r=await vkCall(request,token,'wall.delete',{owner_id:owner,post_id:id})
      return r.ok && r.body.response===1?'confirmed':r.body.error?'rejected':'unknown'
    }
    const r=await request('https://platform-api2.max.ru/messages?message_id='+encodeURIComponent(row.receipt),{...options,method:'DELETE',headers:{Authorization:token},signal:AbortSignal.timeout(15000)})
    const b=await r.json()
    return r.ok && b.success===true?'confirmed':b.success===false || (r.status>=400 && r.status<500 && b.code)?'rejected':'unknown'
  }catch{return 'unknown'}
}
const selection=sql`SELECT p.*,c.org_id,c.network AS platform,c.platform AS channel_key,c.external_id AS target,a.snapshot,d.external_id AS receipt,d.message_ids AS ids,d.media_digest,
  (SELECT e.body FROM placement_edits e WHERE e.material_id=p.material_id AND e.revision=p.revision AND e.channel_id=p.channel_id AND e.confirmed_at IS NOT NULL ORDER BY edition DESC LIMIT 1) AS latest
  FROM confirmed_channel_placements p JOIN channels c ON c.id=p.channel_id JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
  JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id LEFT JOIN LATERAL
  (SELECT cd.* FROM channel_deliveries cd WHERE cd.material_id=p.material_id AND cd.revision=p.revision AND cd.channel_id=p.channel_id AND cd.target=c.external_id
    AND cd.state='sent' AND cd.reconciled_at IS NULL ORDER BY cd.posted_at DESC LIMIT 1) d ON true`
const identity=(id,rev,channel)=>sql`p.material_id=${id} AND p.revision=${rev} AND p.channel_id=${channel}`
export function registerPlacementOperations(app,db,user,fail,env=process.env,request=fetch){
  const path='/api/posts/:id/placement-operations'
  async function access(tx,id,actor,write){
    const row=(await tx.execute(sql`SELECT m.org_id,mem.role FROM materials m JOIN memberships mem ON mem.org_id=m.org_id
      WHERE m.id=${id} AND mem.user_id=${actor.id} FOR UPDATE OF m FOR SHARE OF mem`)).rows[0]
    if(!row || (write && !['admin','approver'].includes(row.role)))fail(403,'Операция с размещением недоступна.')
    return row
  }
  app.get(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{await access(tx,id,actor,false)
      return (await tx.execute(sql`SELECT op.*,u.login AS actor FROM placement_operations op LEFT JOIN users u ON u.id=op.actor_id
        WHERE material_id=${id} ORDER BY created_at DESC,op.id`)).rows})
  })
  app.post(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),data=z.object({id:z.uuid(),revision:z.number().int().positive(),channel:z.string(),
      kind:z.enum(['withdraw','correction','compare','media']),note:z.string().trim().min(1).max(4000),useApi:z.boolean().default(false),replacementRevision:z.number().int().positive().optional()}).parse(req.body)
    const result=await db.transaction(async tx=>{
      const scope=await access(tx,id,actor,true)
      const row=(await tx.execute(sql`${selection} WHERE ${identity(id,data.revision,data.channel)} FOR SHARE OF c`)).rows[0]
      if(!row)fail(404,'Подтверждённое размещение недоступно.')
      const previous=(await tx.execute(sql`SELECT * FROM placement_operations WHERE id=${data.id}`)).rows[0]
      if(previous){
        if(previous.material_id!==id || previous.kind!==data.kind || previous.revision!==data.revision || previous.channel_id!==data.channel || previous.note!==data.note)fail(409,'Идентификатор действия занят.')
        return {state:previous.state,correctionId:previous.correction_id}
      }
      if((await tx.execute(sql`SELECT 1 FROM placement_operations WHERE material_id=${id} AND revision=${data.revision} AND channel_id=${data.channel}
        AND kind IN ('withdraw','media') AND state IN ('pending','unknown')`)).rowCount && ['withdraw','media'].includes(data.kind))fail(409,'Сначала сверьте исход предыдущего действия.')
      if(data.kind==='withdraw' && (await tx.execute(sql`SELECT 1 FROM placement_operations WHERE material_id=${id} AND revision=${data.revision}
        AND channel_id=${data.channel} AND kind='withdraw' AND state IN ('manual','pending','unknown','confirmed')`)).rowCount)fail(409,'Отзыв уже зарегистрирован.')
      let state='manual',correction=null,files=null
      const token=config(row,data.kind==='withdraw'?'WITHDRAW':data.kind==='media'?'EDIT':'SYNC',env)
      if(data.kind==='correction'){
        correction=randomUUID()
        const title=('Исправление · '+(row.snapshot.title||'Публикация')).slice(0,180)
        const content={organization:scope.org_id,title,body:data.note,status:'draft',platforms:[row.channel_key],placed:[],date:'',time:'',tag:row.snapshot.tag??''}
        await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content) VALUES(${correction},${scope.org_id},${title},${data.note},${JSON.stringify(content)}::jsonb)`)
        state='confirmed'
      }else if(data.useApi && token && (data.kind==='withdraw'||data.kind==='media'||data.kind==='compare' && row.platform!=='telegram')){
        if(data.kind==='withdraw' || data.kind==='media'){
          const gate=await tx.execute(sql`SELECT 1 FROM delivery_control dc CROSS JOIN restore_delivery_guard rg WHERE NOT dc.paused AND rg.recovery_id IS NULL FOR SHARE OF dc,rg`)
          if(!gate.rowCount)fail(409,'Доставка приостановлена. Используйте ручной маршрут.')
        }
        state='pending'
        if(data.kind==='media'){
          if(!data.replacementRevision)fail(422,'Выберите согласованную версию с новым комплектом вложений.')
          await assertCurrentPublication(tx,id,fail)
          const approval=(await tx.execute(sql`SELECT snapshot FROM material_approvals WHERE material_id=${id} AND revision=${data.replacementRevision}`)).rows[0]
          if(!approval?.snapshot.platforms?.includes(row.channel_key))fail(422,'Версия не согласована для этой площадки.')
          await ensurePublicationAllowed(tx,{id,org_id:row.org_id,title:approval.snapshot.title??'',body:approval.snapshot.body??'',content:approval.snapshot},fail)
          const approved=channelEdition(approval.snapshot,row.channel_key,row.platform)
          const prepared=await prepareDeliveryMedia(tx,approved,row.org_id,row.platform==='telegram'?publicationText(approved,row.platform):'',env.FILE_ROOT??'./var/private',row.platform)
          if(prepared.reason)fail(422,prepared.reason)
          files=prepared.attachments
          if(row.platform==='telegram' && files.length!==(row.ids?.length||1))state='manual'
        }
      }
      await tx.execute(sql`INSERT INTO placement_operations(id,material_id,revision,channel_id,kind,state,note,actor_id,correction_id,replacement_revision)
        VALUES(${data.id},${id},${data.revision},${data.channel},${data.kind},${state},${data.note},${actor.id},${correction},${data.replacementRevision??null})`)
      return {state,correctionId:correction,...(state==='pending'?{row,token,files}:{})}
    })
    if(!result.row)return result
    const gate=async()=>Boolean((await db.execute(sql`SELECT 1 FROM channels c JOIN memberships m ON m.org_id=c.org_id JOIN users u ON u.id=m.user_id
      JOIN placement_operations op ON op.channel_id=c.id CROSS JOIN delivery_control dc CROSS JOIN restore_delivery_guard rg WHERE
      op.id=${data.id} AND op.state='pending' AND c.external_id=${result.row.target} AND m.user_id=${actor.id} AND m.role IN ('approver','admin')
      AND NOT u.disabled AND NOT dc.paused AND rg.recovery_id IS NULL AND automation_allowed('delivery',c.org_id,c.id)`)).rowCount)
    const action=data.kind==='media'?await replacePlacementMedia(result.row,result.files,result.token,request,async()=>
      await gate() && (result.row.platform==='telegram' || await inspectPlacement(result.row,result.token,request)==='matching')):
      {state:data.kind==='withdraw'?await withdrawPlacement(result.row,result.token,request,gate):await inspectPlacement(result.row,result.token,request)}
    const {state}=action
    await db.transaction(async tx=>{
      const saved=await tx.execute(sql`UPDATE placement_operations SET state=${state},resolution=${action.note??(action.confirmed!=null?'Подтверждённых изменений элементов: '+action.confirmed:null)},resolved_at=now() WHERE id=${data.id} AND state='pending' RETURNING id`)
      if(saved.rowCount && action.digest)await tx.execute(sql`UPDATE channel_deliveries SET media_digest=${action.digest} WHERE material_id=${id} AND revision=${data.revision}
        AND channel_id=${data.channel} AND target=${result.row.target} AND external_id=${result.row.receipt} AND reconciled_at IS NULL AND state='sent'`)
    })
    return {state}
  })
  app.post(path+'/:job/confirm',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),job=z.uuid().parse(req.params.job)
    const data=z.object({note:z.string().trim().min(1).max(4000),done:z.boolean()}).parse(req.body)
    return db.transaction(async tx=>{await access(tx,id,actor,true)
      const r=await tx.execute(sql`UPDATE placement_operations SET state=${data.done?'confirmed':'rejected'},resolution=${data.note},resolved_at=now(),resolved_by=${actor.id}
        WHERE id=${job} AND material_id=${id} AND (state IN ('manual','unknown','different','unavailable') OR state='pending' AND created_at<now()-interval '2 minutes') RETURNING id`)
      if(!r.rowCount)fail(409,'Состояние уже изменилось.')
      return {ok:true}
    })
  })
}
// Each target is re-read. Missing and inaccessible are recorded together and never trigger a resubmission.
export async function registerSyncWorker(boss,pool,env=process.env,request=fetch){
  const db=drizzle(pool),queue='channel-placement-sync'
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    for(const c of (await db.execute(sql`SELECT * FROM channels WHERE network IN ('vk','max')`)).rows){
      const p=c.network.toUpperCase(),s=channelEnvironment(c.org_id,c.platform)
      const {token,target}=readChannelConnection(env,p,s)
      if(env['SYNC_'+p+'_ENABLED_'+s]!=='true' || !token || c.external_id!==target)continue
      const rows=(await db.execute(sql`${selection} WHERE c.id=${c.id} AND d.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM placement_operations op WHERE
        op.material_id=p.material_id AND op.revision=p.revision AND op.channel_id=c.id AND ((op.kind='compare' AND op.created_at>now()-interval '24 hours') OR (op.kind='withdraw' AND op.state='confirmed')))
        ORDER BY p.confirmed_at LIMIT 20`)).rows
      for(const row of rows){
        const token=config(row,'SYNC',env)
        if(!token)continue
        const state=await inspectPlacement(row,token,request)
        await db.execute(sql`INSERT INTO placement_operations(id,material_id,revision,channel_id,kind,state,note,actor_id)
          SELECT gen_random_uuid(),${row.material_id},${row.revision},c.id,'compare',${state},'Плановая проверка API',NULL FROM channels c
          WHERE c.id=${c.id} AND c.external_id=${row.target}`)
      }
    }
  })
  await boss.schedule(queue,'27 * * * *')
}
