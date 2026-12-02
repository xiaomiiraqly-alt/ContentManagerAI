import {assertCurrentPublication,detectSensitivity} from './data-policy.mjs'
import {channelEdition} from './channel-edition.mjs'
import {registerPlacementOperations} from './placement-operations.mjs'
import {editReceipt,canSendEdit,sendPlacementEdit} from './send-placement-edit.mjs'
import {originalPlacementText,telegramEditMode} from './telegram-edits.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {plainText} from '../src/editor-data.js'

export function registerPlacementEdits(app,db,user,fail,env=process.env,request=fetch){
  registerPlacementOperations(app,db,user,fail,env,request)
  const base='/api/posts/:id/placement-edits'
  const placement=z.object({revision:z.number().int().positive(),channel:z.string().min(1),edition:z.number().int().nonnegative()})
  async function access(tx,id,actor,write){
    const row=(await tx.execute(sql`SELECT m.role FROM materials p JOIN memberships m ON m.org_id=p.org_id
      WHERE p.id=${id} AND m.user_id=${actor.id} ${write?sql`FOR UPDATE OF p FOR SHARE OF m`:sql``}`)).rows[0]
    if(!row || (write && !['approver','admin'].includes(row.role)))fail(403,'Недостаточно прав для работы с размещением')
  }
  app.get(base,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      await access(tx,id,actor,false)
      const rows=(await tx.execute(sql`SELECT p.revision,p.channel_id,c.network AS platform,c.platform AS channel_key,a.snapshot,c.org_id,c.external_id AS target, ((SELECT paused FROM delivery_control) OR NOT EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)) AS paused, (${editReceipt}) AS message_id,
        coalesce((SELECT jsonb_agg(jsonb_build_object('edition',e.edition,'body',e.body,'confirmedAt',e.confirmed_at,
          'apiState',CASE WHEN e.api_state='pending' AND e.api_started_at<now()-interval '1 minute' THEN 'unknown' ELSE e.api_state END,'proposer',u.login,'confirmer',v.login) ORDER BY e.edition)
          FROM placement_edits e JOIN users u ON u.id=e.proposed_by LEFT JOIN users v ON v.id=e.confirmed_by
          WHERE (e.material_id,e.revision,e.channel_id)=(p.material_id,p.revision,p.channel_id)), '[]') AS edits
        FROM confirmed_channel_placements p JOIN channels c ON c.id=p.channel_id
        JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
        JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id
        WHERE p.material_id=${id} ORDER BY p.revision DESC,c.platform`)).rows
      return rows.map(row=>({...row,snapshot:channelEdition(row.snapshot,row.channel_key,row.platform)})).map(row=>({revision:row.revision,channel_id:row.channel_id,edits:row.edits,platform:row.platform,caption:row.platform==='telegram' && telegramEditMode(row.snapshot)==='caption',canSend:canSendEdit(row,env),original:originalPlacementText(row.snapshot,row.platform)}))
    })
  })
  app.post(base+'/send',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),data=placement.parse(req.body)
    return sendPlacementEdit(db,id,data,actor,access,fail,env,request)
  })
  for(const confirm of [false,true]){
    app.post(base+(confirm?'/confirm':''),async req=>{
      const actor=await user(req),id=z.uuid().parse(req.params.id)
      const data=(confirm?placement:placement.extend({disclosureReason:z.string().trim().min(4).max(1000).optional(),body:z.string().trim().min(1).max(50000)})).parse(req.body)
      return db.transaction(async tx=>{
        await access(tx,id,actor,true)
        const key=sql`material_id=${id} AND revision=${data.revision} AND channel_id=${data.channel}`
        const target=(await tx.execute(sql`SELECT a.snapshot,c.network AS platform,c.platform AS channel_key FROM confirmed_channel_placements p
          JOIN channels c ON c.id=p.channel_id JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
          JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id
          WHERE p.material_id=${id} AND p.revision=${data.revision} AND p.channel_id=${data.channel}`)).rows[0]
        if(target)target.snapshot=channelEdition(target.snapshot,target.channel_key,target.platform)
        if(!target)fail(409,'Подтверждённое размещение отсутствует')
        await assertCurrentPublication(tx,id,fail)
        const latest=(await tx.execute(sql`SELECT edition,body,disclosure_reason,confirmed_at,(api_state='pending' AND api_started_at>now()-interval '1 minute') AS sending FROM placement_edits WHERE ${key} ORDER BY edition DESC LIMIT 1`)).rows[0]
        if(data.edition!==(latest?.edition ?? 0))fail(409,'История изменилась. Обновите список правок.')
        if(confirm){
          if(!latest)fail(409,'Нет правки для подтверждения')
          if(detectSensitivity(latest.body).length&&!latest.disclosure_reason)fail(409,'Для чувствительной правки требуется решение о допуске.')
          if(latest.sending)fail(409,'Дождитесь результата отправки')
          if(!latest.confirmed_at)await tx.execute(sql`UPDATE placement_edits SET confirmed_at=now(),confirmed_by=${actor.id}
            WHERE ${key} AND edition=${data.edition}`)
        }else{
          if(latest && !latest.confirmed_at)fail(409,'Предыдущая правка ожидает подтверждения')
          if(target.platform==='telegram' && telegramEditMode(target.snapshot)==='caption' && Array.from(plainText(data.body)).length>1024)
            fail(422,'Сократите подпись до 1024 символов')
          if(detectSensitivity(data.body).length && !data.disclosureReason)fail(409,'Обоснуйте выпуск правки с чувствительными сведениями.')
          if(data.body===(latest?.body ?? originalPlacementText(target.snapshot,target.platform)).trim())fail(422,'Введите изменённый текст')
          await tx.execute(sql`INSERT INTO placement_edits(material_id,revision,channel_id,edition,body,proposed_by,disclosure_reason)
            VALUES(${id},${data.revision},${data.channel},${data.edition+1},${data.body},${actor.id},${data.disclosureReason??null})`)
        }
        return {ok:true}
      })
    })
  }
}
