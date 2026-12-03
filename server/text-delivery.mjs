import {channelEdition} from './channel-edition.mjs'
import {assessDisclosure} from './data-policy.mjs'
import {loggedTransport} from './delivery-response-log.mjs'
import {mediaDigest} from './delivery-receipt.mjs'
import {channelConnections} from './channel-connections.mjs'
import {prepareDeliveryMedia} from './delivery-media.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'
import {publicationText,plainText} from '../src/editor-data.js'

import {telegramText} from './telegram-delivery.mjs'
import {maxMessage,maxText} from './max-delivery.mjs'

import {vkText} from './vk-delivery.mjs'

const adapters={
  telegram:{target:/^-100\d+$/,send:telegramText,withinLimit:text=>Array.from(plainText(text)).length<=4096},
  max:{target:/^-?[1-9]\d*$/,send:maxText,withinLimit:text=>Array.from(maxMessage(text).text).length<=4000},
  vk:{target:/^-?[1-9]\d*$/,send:vkText,withinLimit:text=>Array.from(plainText(text)).length<=15895}
}

export async function deliverText(db,platform,config,request=fetch) {
  const adapter=Object.hasOwn(adapters,platform) && adapters[platform]
  if(!adapter || !config?.channel || !config.token || !adapter.target.test(config.target))return
  await db.execute(sql`UPDATE channel_deliveries SET state='unknown',detail='Обработчик не записал результат'
    WHERE state='sending' AND started_at<now()-interval '2 minutes'`)
  const job=await db.transaction(async tx=>{
    const gate=await tx.execute(sql`SELECT (paused OR NOT EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)) AS paused FROM delivery_control FOR SHARE`)
    if(gate.rows[0].paused)return
    const row=(await tx.execute(sql`SELECT d.*,a.snapshot,p.title,p.body,p.content,p.org_id,c.platform AS channel_key FROM channel_deliveries d
      JOIN materials p ON p.id=d.material_id AND p.revision=d.revision
      JOIN channels c ON c.id=d.channel_id AND c.org_id=p.org_id AND c.external_id=d.target
      JOIN material_approvals a ON a.material_id=p.id AND a.revision=d.revision
      JOIN memberships m ON m.user_id=d.requested_by AND m.org_id=p.org_id JOIN users u ON u.id=m.user_id
      WHERE automation_allowed('delivery',p.org_id,c.id) AND NOT d.on_hold AND d.state='queued' AND c.network=${platform} AND c.id=${config.channel} AND d.target=${config.target}
      AND NOT u.disabled AND m.role IN ('approver','admin') AND p.content->>'status'='ready'
      AND NOT coalesce((p.content->'placed') ? c.id,false)
      AND NOT EXISTS(SELECT 1 FROM interagency_release_windows w WHERE w.target_material_id=p.id
        AND (w.release_at IS NULL OR w.release_at>now() OR NOT(c.platform=ANY(w.platforms))))
      AND coalesce(d.dispatch_at,(p.planned_on+coalesce(nullif(p.content->>'time',''),'00:00')::time) AT TIME ZONE 'Europe/Moscow','-infinity') <=now()
      AND (d.next_attempt_at IS NULL OR d.next_attempt_at<=now())
      AND (d.after_channel IS NULL OR EXISTS(SELECT 1 FROM confirmed_channel_placements prev WHERE
        prev.material_id=p.id AND prev.revision=p.revision AND prev.channel_id=d.after_channel))
      AND NOT EXISTS(SELECT 1 FROM channel_deliveries x WHERE x.material_id=p.id AND x.channel_id=c.id AND x.state IN ('sending','unknown'))
      ORDER BY d.priority DESC,d.requested_at,d.id LIMIT 1 FOR UPDATE OF p,d SKIP LOCKED`)).rows[0]
    if(!row)return
    if(!(await assessDisclosure(tx,{...row,id:row.material_id})).allowed){
      await tx.execute(sql`UPDATE channel_deliveries SET state='manual',detail='Проверьте допуск к публикации' WHERE id=${row.id}`)
      return
    }
    if(row.expires_at && new Date(row.expires_at)<=new Date() && row.overdue_action!=='send'){
      if(row.overdue_action==='reschedule'){
        await tx.execute(sql`UPDATE channel_deliveries SET dispatch_at=now()+reschedule_minutes*interval '1 minute',
          expires_at=now()+reschedule_minutes*interval '1 minute'+greatest(interval '1 minute',expires_at-coalesce(dispatch_at,
            (snapshot_date+snapshot_time) AT TIME ZONE 'Europe/Moscow',requested_at)),detail='Перенесено по правилу рубрики',
          attempts=attempts || jsonb_build_array(jsonb_build_object('state','rescheduled','at',now(),'detail','Перенесено по правилу рубрики'))
          FROM (SELECT p.planned_on AS snapshot_date,coalesce(nullif(p.content->>'time',''),'00:00')::time AS snapshot_time FROM materials p WHERE p.id=${row.material_id}) context
          WHERE id=${row.id}`)
        return
      }
      await tx.execute(sql`UPDATE channel_deliveries SET state=${row.overdue_action==='skip'?'cancelled':'manual'},
        cancel_reason='overdue',detail='Истёк срок по политике рубрики. Для переноса задайте новое время.' WHERE id=${row.id}`)
      return
    }
    const post=channelEdition(row.snapshot,row.channel_key,platform),text=publicationText(post,platform)
    const hasMedia=post.image || post.imageAssetId || post.channelFiles?.[platform]?.length
    let prepared={text}
    if(hasMedia){
      prepared=await prepareDeliveryMedia(tx,post,row.org_id,text,config.fileRoot ?? process.env.FILE_ROOT ?? './var/private',platform)
      if(platform!=='telegram' && !prepared.reason && !adapter.withinLimit(prepared.text))prepared={reason:'Текст с подписями превышает лимит площадки'}
    }else if(!text.trim() || !adapter.withinLimit(text)){
      prepared={reason:'Используйте комплект ручной выдачи'}
    }
    if(prepared.reason){
      await tx.execute(sql`UPDATE channel_deliveries SET state='manual',detail=${prepared.reason} WHERE id=${row.id}`)
      return
    }
    await tx.execute(sql`UPDATE channel_deliveries SET state='sending',started_at=now(),attempt_count=attempt_count+1 WHERE id=${row.id}`)
    return {...row,...prepared}
  })
  if(!job)return

  async function canPost(){
    if(config.authorized && !config.authorized())return false
    const check=await db.execute(sql`SELECT 1 FROM channel_deliveries d JOIN materials p ON p.id=d.material_id
      JOIN channels c ON c.id=d.channel_id AND c.org_id=p.org_id JOIN memberships m ON m.org_id=p.org_id AND m.user_id=d.requested_by
      JOIN users u ON u.id=m.user_id CROSS JOIN delivery_control gate WHERE d.id=${job.id} AND d.state='sending' AND d.started_at>=now()-interval '2 minutes'
      AND automation_allowed('delivery',p.org_id,c.id) AND NOT gate.paused AND EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL) AND p.revision=d.revision AND p.content->>'status'='ready' AND c.external_id=d.target
      AND (d.expires_at IS NULL OR d.overdue_action='send' OR now()<d.expires_at)
      AND NOT EXISTS(SELECT 1 FROM interagency_release_windows w WHERE w.target_material_id=p.id
        AND (w.release_at IS NULL OR w.release_at>now() OR NOT(c.platform=ANY(w.platforms))))
      AND m.role IN ('approver','admin') AND NOT u.disabled AND NOT coalesce((p.content->'placed') ? c.id,false)`)
    if(!check.rowCount)return false
    const latest=(await db.execute(sql`SELECT id,org_id,title,body,content FROM materials WHERE id=${job.material_id}`)).rows[0]
    return Boolean(latest && (await assessDisclosure(db,latest)).allowed)
  }
  const result=await canPost()
    ? await adapter.send(job.target,config.token,job.text,loggedTransport(db,job.id,platform,request),job.id,job.attachments,canPost)
    : {state:'cancelled',detail:'Разрешение на отправку изменилось до обращения к площадке'}
  await db.transaction(async tx=>{
    const material=(await tx.execute(sql`SELECT revision,content FROM materials WHERE id=${job.material_id} FOR UPDATE`)).rows[0]
    const retry=result.state==='failed' && result.retryAfter && job.attempt_count<2
    const link=result.state==='sent' && (platform==='vk'?'https://vk.com/wall'+result.id:platform==='telegram'?'https://t.me/c/'+job.target.slice(4)+'/'+result.id:result.url)
    const recorded=await tx.execute(sql`UPDATE channel_deliveries SET state=${retry?'queued':result.state},publication_url=${link||null},media_digest=${result.media?mediaDigest(result.media):null},
      next_attempt_at=CASE WHEN ${Boolean(retry)} THEN now()+(${Math.min(86400,Math.max(60*(job.attempt_count+1),Number(result.retryAfter)||0))}::int * interval '1 second') END,
      attempts=attempts || ${JSON.stringify([{at:new Date().toISOString(),state:result.state,id:result.id??null,detail:result.detail??null}])}::jsonb,detail=${result.detail ?? null},
      message_ids=${JSON.stringify(result.ids ?? [])}::jsonb,external_id=${result.id ?? null},posted_at=${result.at ?? null} WHERE id=${job.id} AND state='sending' RETURNING id`)
    if(!recorded.rowCount || result.state!=='sent' || material.revision!==job.revision)return
    const post=material.content
    post.placed=[...new Set([...(post.placed ?? []),job.channel_id])]
    if(post.placed.length===post.platforms.length)post.status='published'
    await tx.execute(sql`UPDATE materials SET content=${JSON.stringify(post)}::jsonb WHERE id=${job.material_id}`)
  })
  return result
}

export async function registerDeliveryWorkers(boss,pool,env=process.env) {
  const db=drizzle(pool)
  const platforms=Object.keys(adapters).filter(platform=>env['DELIVERY_'+platform.toUpperCase()+'_ENABLED']==='true')
  for(const platform of platforms){
    const queue=platform+'-delivery'
    await boss.createQueue(queue)
    await boss.work(queue,{batchSize:1},async()=>{for(const cfg of await channelConnections(pool,platform,env,'delivery'))await deliverText(db,platform,cfg)})
    await boss.schedule(queue,'* * * * *')
  }
  return async function updatePresence(workerId){
    const active=new Set(boss.getWipData().map(worker=>worker.name))
    const connections=[]
    for(const platform of platforms){
      if(!active.has(platform+'-delivery'))continue
      for(const {channel,target} of await channelConnections(pool,platform,env,'delivery')){
        if(adapters[platform].target.test(target))connections.push({channel,target})
      }
    }
    await pool.query(`INSERT INTO delivery_worker_presence(worker_id,connections) VALUES($1,$2)
      ON CONFLICT(worker_id) DO UPDATE SET seen_at=now(),connections=excluded.connections`,[workerId,JSON.stringify(connections)])
    await pool.query("DELETE FROM delivery_worker_presence WHERE seen_at<now()-interval '10 minutes'")
  }
}
