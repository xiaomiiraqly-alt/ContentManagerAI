import {assertCurrentPublication,detectSensitivity} from './data-policy.mjs'
import {channelEdition} from './channel-edition.mjs'
import {sql} from 'drizzle-orm'
import {plainText} from '../src/editor-data.js'
import {canEditTelegram,originalPlacementText,prepareTelegramEdit,editTelegramMessage} from './telegram-edits.mjs'
import {maxMessage} from './max-delivery.mjs'
import {maxEditToken,editMaxMessage} from './max-edits.mjs'
import {vkEditToken,editVkWall} from './vk-edits.mjs'

// A manually reconciled ID is not a Bot API receipt.
export const editReceipt=sql`SELECT CASE WHEN count(*)=1 THEN min(d.external_id) END FROM channel_deliveries d
  WHERE d.material_id=p.material_id AND d.revision=p.revision AND d.channel_id=c.id AND d.state='sent'
  AND d.target=c.external_id AND d.reconciled_at IS NULL`

const wallAdapters={vk:{token:vkEditToken,send:editVkWall},max:{token:maxEditToken,send:editMaxMessage}}

export function canSendEdit(row,env){
  if(Object.hasOwn(wallAdapters,row.platform))return !row.paused && Boolean(wallAdapters[row.platform].token(row,env))
  return canEditTelegram(row,env)
}

export async function sendPlacementEdit(db,id,data,actor,access,fail,env,request){
  const key=sql`material_id=${id} AND revision=${data.revision} AND channel_id=${data.channel} AND edition=${data.edition}`
  const job=await db.transaction(async tx=>{
    await access(tx,id,actor,true)
    const row=(await tx.execute(sql`SELECT p.*,c.org_id,c.network AS platform,c.platform AS channel_key,c.external_id AS target,a.snapshot,
      (${editReceipt}) AS message_id,(g.paused OR NOT EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)) AS paused FROM confirmed_channel_placements p
      JOIN channels c ON c.id=p.channel_id JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id
      JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
      CROSS JOIN delivery_control g WHERE p.material_id=${id} AND p.channel_id=${data.channel}
      AND p.revision=${data.revision} FOR SHARE OF g,c`)).rows[0]
    if(row)row.snapshot=channelEdition(row.snapshot,row.channel_key,row.platform)
    if(!row || !canSendEdit(row,env))fail(409,'Правка через API недоступна. Используйте ручное подтверждение.')
    await assertCurrentPublication(tx,id,fail)
    const edit=(await tx.execute(sql`UPDATE placement_edits SET api_state='pending',api_started_at=now(),api_actor=${actor.id}
      WHERE ${key} AND confirmed_at IS NULL AND api_state IS NULL RETURNING body,disclosure_reason`)).rows[0]
    if(!edit)fail(409,'Правка уже обработана или требует сверки')
    if(detectSensitivity(edit.body).length&&!edit.disclosure_reason)fail(409,'Требуется допуск правки к публикации.')
    if(Object.hasOwn(wallAdapters,row.platform)){
      if(row.platform==='max' && Array.from(maxMessage(edit.body).text).length>4000)fail(422,'Сократите текст для Макс')
      if(row.platform==='vk' && Array.from(plainText(edit.body)).length>15895)fail(422,'Сократите текст для VK')
      const previous=(await tx.execute(sql`SELECT body FROM placement_edits WHERE material_id=${id} AND revision=${data.revision}
        AND channel_id=${data.channel} AND edition<${data.edition} AND confirmed_at IS NOT NULL ORDER BY edition DESC LIMIT 1`)).rows[0]
      return {platform:row.platform,target:row.target,receipt:row.message_id,previous:previous?.body ?? originalPlacementText(row.snapshot,row.platform),
        body:edit.body,token:wallAdapters[row.platform].token(row,env)}
    }
    return prepareTelegramEdit(row,edit.body,env,fail)
  })
  const state=job.platform?await wallAdapters[job.platform].send(job,request):await editTelegramMessage(job,request)
  await db.execute(sql`UPDATE placement_edits SET api_state=${state},
    confirmed_at=CASE WHEN ${state}='confirmed' THEN now() END,
    confirmed_by=CASE WHEN ${state}='confirmed' THEN api_actor END
    WHERE ${key} AND api_state='pending' AND confirmed_at IS NULL`)
  return {state}
}
