import {readManagedSecret} from './managed-secrets.mjs'
import {createHash,timingSafeEqual} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {plainText} from '../src/editor-data.js'
import {channelEnvironment} from '../src/channel-address.js'
import {channelEdition} from './channel-edition.mjs'
import {originalPlacementText} from './telegram-edits.mjs'
const digest=s=>createHash('sha256').update(s).digest()
const hashTags=text=>[...new Set(text.match(/#[\p{L}\p{N}_]+/gu)??[])].slice(0,100)
function normalize(update,fail){
  const kind=['channel_post','edited_channel_post','message_reaction_count'].find(k=>update?.[k])
  if(!kind)return null
  const m=update[kind],stamp=m.edit_date??m.date
  if(m.chat?.type!=='channel' || !Number.isSafeInteger(m.chat.id) || !Number.isSafeInteger(m.message_id) || m.message_id<=0 ||
    !Number.isSafeInteger(update.update_id)||update.update_id<0 || !Number.isSafeInteger(stamp)||!Number.isSafeInteger(m.date)||m.date<=0 || stamp<m.date || stamp*1000>Date.now()+60000)
    fail(422,'Некорректное событие канала.')
  let payload
  if(kind==='message_reaction_count'){
    if(!Array.isArray(m.reactions) || !m.reactions.every(r=>Number.isSafeInteger(r?.total_count)&&r.total_count>=0))fail(422,'Некорректный счётчик.')
    const reactions=m.reactions.reduce((sum,r)=>sum+r.total_count,0)
    if(!Number.isSafeInteger(reactions))fail(422,'Некорректный счётчик.')
    payload={reactions}
  }else{
    const text=m.text??m.caption??''
    if(typeof text!=='string' || text.length>50000)fail(422,'Некорректный текст сообщения.')
    const media=[]
    for(const k of ['photo','video','audio','document','animation','voice','video_note','sticker']){
      const file=k==='photo'?m.photo?.at(-1):m[k]
      if(file)media.push({kind:k,name:String(file.file_name??k).slice(0,255),unique:String(file.file_unique_id??'').slice(0,200)})
    }
    payload={text,media,album:m.media_group_id??null,hashtags:hashTags(text)}
  }
  return {kind,target:String(m.chat.id),id:String(m.message_id),update:update.update_id,stamp,date:m.date,payload}
}

export function registerTelegramUpdates(app,db,fail,env=process.env){
  async function accept(req){
    const org=req.params.org,key=req.params.key??'telegram',suffix=channelEnvironment(org,key)
    const secret=readManagedSecret(env,'TELEGRAM_OBSERVATION_SECRET_'+suffix),target=env['TELEGRAM_TARGET_'+suffix]
    const supplied=req.headers['x-telegram-bot-api-secret-token']
    if(!secret || secret.length<32 || !target || typeof supplied!=='string' || !timingSafeEqual(digest(secret),digest(supplied)))fail(403,'Недействительная подпись канала.')
    const item=normalize(req.body,fail)
    if(!item || item.target!==target)return {accepted:false}
    return db.transaction(async tx=>{
      const c=(await tx.execute(sql`SELECT id FROM channels WHERE org_id=${org} AND platform=${key} AND network='telegram' AND external_id=${target} FOR SHARE`)).rows[0]
      if(!c)fail(409,'Привязка канала изменилась.')
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('telegram:update'),hashtext(${c.id}))`)
      const seen=await tx.execute(sql`INSERT INTO telegram_channel_updates(channel_id,update_id,message_id,kind,occurred_at,payload)
        VALUES(${c.id},${item.update},${item.id}::bigint,${item.kind},to_timestamp(${item.stamp}),${JSON.stringify(item.payload)}::jsonb) ON CONFLICT DO NOTHING`)
      if(!seen.rowCount)return {accepted:true,duplicate:true}
      const deliveries=(await tx.execute(sql`SELECT d.*,a.snapshot FROM channel_deliveries d JOIN material_approvals a ON a.material_id=d.material_id AND a.revision=d.revision
        JOIN materials m ON m.id=d.material_id AND m.org_id=${org}
        WHERE d.channel_id=${c.id} AND d.target=${target} AND d.state='sent' AND d.reconciled_at IS NULL
          AND (d.external_id=${item.id} OR d.message_ids ? ${item.id}) AND d.posted_at<=to_timestamp(${item.stamp}) LIMIT 2`)).rows
      const d=deliveries.length===1?deliveries[0]:null
      if(item.kind==='message_reaction_count'){
        if(!d)return {accepted:true,linked:false}
        const ids=d.message_ids?.length?d.message_ids:[d.external_id]
        const samples=(await tx.execute(sql`SELECT DISTINCT ON(message_id) message_id,payload FROM telegram_channel_updates
          WHERE channel_id=${c.id} AND kind=${item.kind} AND message_id::text IN(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
            AND occurred_at<=to_timestamp(${item.stamp}) ORDER BY message_id,occurred_at DESC,update_id DESC`)).rows
        if(samples.length!==ids.length)return {accepted:true,awaitingAlbum:true}
        const metrics={reactions:samples.reduce((n,r)=>n+r.payload.reactions,0),views:null,reach:null,comments:null,reposts:null}
        await tx.execute(sql`INSERT INTO placement_statistics(material_id,revision,channel_id,observed_at,source,origin,metrics)
          VALUES(${d.material_id},${d.revision},${c.id},to_timestamp(${item.stamp}),'Telegram · message_reaction_count','api',${JSON.stringify(metrics)}::jsonb)
          ON CONFLICT(material_id,revision,channel_id,observed_at,source,origin) DO UPDATE SET metrics=excluded.metrics`)
      }else{
        const metadata={telegramUpdatedAt:item.stamp,telegramUpdate:item.update,hashtags:item.payload.hashtags,attachments:item.payload.media}
        await tx.execute(sql`INSERT INTO publication_archive(id,channel_id,external_id,source_url,original_text,published_at,metadata)
          VALUES(gen_random_uuid(),${c.id},${item.id},${'https://t.me/c/'+target.slice(4)+'/'+item.id},${item.payload.text},to_timestamp(${item.date}),${JSON.stringify(metadata)}::jsonb)
          ON CONFLICT(channel_id,external_id) DO UPDATE SET original_text=excluded.original_text,metadata=publication_archive.metadata||excluded.metadata
          WHERE (coalesce((publication_archive.metadata->>'telegramUpdatedAt')::bigint,0),coalesce((publication_archive.metadata->>'telegramUpdate')::bigint,0))
              <(${item.stamp},${item.update})`)
        if(d && item.kind==='edited_channel_post'){
          const edit=(await tx.execute(sql`SELECT body FROM placement_edits WHERE material_id=${d.material_id} AND revision=${d.revision} AND channel_id=${c.id}
            AND confirmed_at<=to_timestamp(${item.stamp}) ORDER BY edition DESC LIMIT 1`)).rows[0]
          const original=channelEdition(d.snapshot,key,'telegram'),expected=plainText(edit?.body??originalPlacementText(original,'telegram'))
          const state=item.payload.text!==expected?'different':item.payload.media.length?'unavailable':'matching'
          await tx.execute(sql`INSERT INTO placement_operations(id,material_id,revision,channel_id,kind,state,note)
            VALUES(gen_random_uuid(),${d.material_id},${d.revision},${c.id},'compare',${state},${'Telegram edited_channel_post · сообщение '+item.id+' · '+new Date(item.stamp*1000).toISOString()})`)
        }
      }
      return {accepted:true,linked:Boolean(d)}
    })
  }
  for(const path of ['/api/observations/telegram/:org','/api/observations/telegram/:org/:key'])
    app.post(path,{bodyLimit:262144,config:{telegramObservation:true}},accept)
}
