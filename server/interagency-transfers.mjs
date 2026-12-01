import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const uuid=z.uuid().transform(value=>value.toLowerCase())
const proposal=z.object({id:uuid,materialId:uuid,sourceRevision:z.number().int().positive(),
  targetOrg:z.string().min(1).max(120),mode:z.enum(['exact','adapt','independent']),
  intervalMinutes:z.number().int().min(0).max(43200),instructions:z.string().trim().max(4000),
  platforms:z.array(z.string().trim().min(1).max(64)).min(1).max(16),
  allowedRubrics:z.array(z.string().trim().min(1).max(120)).min(1).max(50)})

function withoutSignature(value,signature){
  if(typeof value!=='string')return ''
  const known=typeof signature==='string'?signature.trim():''
  if(!known)return value
  const lines=value.trimEnd().split(/\r?\n/)
  let end=lines.length
  while(end && (!lines[end-1].trim() || /^#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)*$/u.test(lines[end-1].trim())))end--
  const tail=lines.slice(0,end).join('\n')
  if(tail!==known && !tail.endsWith('\n'+known))return value
  return [tail.slice(0,tail.length-known.length).trimEnd(),lines.slice(end).join('\n').trim()].filter(Boolean).join('\n\n')
}

function transferSnapshot(original,platforms){
  const variants={}
  for(const key of platforms){
    if(typeof original.versions?.[key]==='string')variants[key]=withoutSignature(original.versions[key],original.rubricSignature)
  }
  const date=z.iso.date().safeParse(original.eventDate)
  return {title:original.title,body:withoutSignature(original.body,original.rubricSignature),tag:original.tag,
    eventDate:date.success?date.data:'',versions:variants}
}

const display=sql`id,snapshot->>'title' AS title,snapshot->>'tag' AS tag,snapshot->>'body' AS body,
  source_org AS "sourceOrg",target_org AS "targetOrg",source_material_id AS "materialId",source_revision AS "sourceRevision",
  event_id AS "eventId",mode,interval_minutes AS "intervalMinutes",instructions,status,target_material_id AS "targetMaterialId",
  offered_at AS "offeredAt",platforms,allowed_rubrics AS "allowedRubrics",decision_note AS "decisionNote"`

async function access(tx,org,actor,write,fail){
    const row=(await tx.execute(sql`SELECT role FROM memberships WHERE user_id=${actor.id} AND org_id=${org} FOR SHARE`)).rows[0]
    if(!row || (write&&!['editor','admin','approver'].includes(row.role)))fail(403,'Недостаточно прав для межведомственных предложений')
  }

export function registerInteragencyTransfers(app,db,user,fail){
  const base='/api/organizations/:id/transfers'
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await access(tx,org,actor,false,fail)
      const organizations=(await tx.execute(sql`SELECT o.id,o.name,ARRAY(SELECT c.platform FROM channels c WHERE c.org_id=o.id ORDER BY c.platform) AS platforms
        FROM organizations o WHERE o.id<>${org} ORDER BY o.name,o.id`)).rows
      const approved=(await tx.execute(sql`SELECT m.id,m.revision,a.snapshot->>'title' AS title,a.snapshot->>'tag' AS tag
        FROM materials m JOIN material_approvals a ON a.material_id=m.id AND a.revision=m.revision
        WHERE m.org_id=${org} AND m.content->>'status' IN ('ready','published') AND btrim(coalesce(a.snapshot->>'tag',''))<>''
        ORDER BY a.approved_at DESC,m.id`)).rows
      const inbox=(await tx.execute(sql`SELECT ${display} FROM interagency_transfers WHERE target_org=${org} ORDER BY offered_at DESC,id`)).rows
      const outbox=(await tx.execute(sql`SELECT ${display} FROM interagency_transfers WHERE source_org=${org} ORDER BY offered_at DESC,id`)).rows
      return {organizations,approved,inbox,outbox}
    },{isolationLevel:'repeatable read'})
  })
  app.post(base,async req=>{
    const actor=await user(req)
    return db.transaction(tx=>createInteragencyOffer(tx,actor,req.params.id,req.body,fail))
  })
}

export async function createInteragencyOffer(tx,actor,org,payload,fail){
  const data=proposal.parse(payload)
  if(data.targetOrg===org)fail(422,'Выберите другое учреждение')
  const rubrics=[...new Set(data.allowedRubrics)].sort(),platforms=[...new Set(data.platforms)].sort()
  if(rubrics.length!==data.allowedRubrics.length || platforms.length!==data.platforms.length)fail(422,'Повторяются площадки или рубрики')
  await access(tx,org,actor,true,fail)
  const key=sql`(id=${data.id} OR (source_material_id=${data.materialId} AND source_revision=${data.sourceRevision} AND target_org=${data.targetOrg}))`
  async function existing(){
    const rows=(await tx.execute(sql`SELECT id,source_org,source_material_id,source_revision,target_org,mode,interval_minutes,instructions,allowed_rubrics,platforms,status
      FROM interagency_transfers WHERE ${key}`)).rows
    if(!rows.length)return null
    const [row]=rows
    if(rows.length!==1 || row.source_org!==org || row.source_material_id!==data.materialId || row.source_revision!==data.sourceRevision ||
      row.target_org!==data.targetOrg || row.mode!==data.mode || row.interval_minutes!==data.intervalMinutes || row.instructions!==data.instructions ||
      JSON.stringify(row.allowed_rubrics)!==JSON.stringify(rubrics) || JSON.stringify(row.platforms)!==JSON.stringify(platforms))
      fail(409,'Предложение уже зарегистрировано с другими параметрами')
    return {id:row.id,status:row.status}
  }
  const repeat=await existing()
  if(repeat)return repeat
  const row=(await tx.execute(sql`SELECT m.event_id,a.snapshot FROM materials m JOIN material_approvals a ON a.material_id=m.id AND a.revision=m.revision
    WHERE m.id=${data.materialId} AND m.org_id=${org} AND m.revision=${data.sourceRevision} AND m.content->>'status' IN ('ready','published')
    FOR UPDATE OF m`)).rows[0]
  if(!row)fail(409,'Текущая версия материала не согласована или недоступна')
  if(typeof row.snapshot.title!=='string'||!row.snapshot.title.trim())fail(422,'В согласованной версии отсутствует заголовок')
  if(!rubrics.includes(row.snapshot.tag))fail(422,'Рубрика согласованной версии не разрешена для передачи')
  const targetChannels=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${data.targetOrg}
    AND platform IN (SELECT value FROM jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb)) ORDER BY id FOR SHARE`)).rows
  if(targetChannels.length!==platforms.length)fail(422,'Площадка недоступна учреждению-получателю')
  const snapshot=transferSnapshot(row.snapshot,platforms)
  let eventId=row.event_id
  if(!eventId){
    eventId=randomUUID()
    await tx.execute(sql`INSERT INTO editorial_events(id,title,event_date,created_by) VALUES(${eventId},${snapshot.title},NULLIF(${snapshot.eventDate},'')::date,${actor.id})`)
    await tx.execute(sql`UPDATE materials SET event_id=${eventId} WHERE id=${data.materialId}`)
  }
  const saved=await tx.execute(sql`INSERT INTO interagency_transfers(id,source_org,target_org,source_material_id,source_revision,event_id,snapshot,mode,interval_minutes,
    platforms,allowed_rubrics,instructions,offered_by) VALUES(${data.id},${org},${data.targetOrg},${data.materialId},${data.sourceRevision},${eventId},
    ${JSON.stringify(snapshot)}::jsonb,${data.mode},${data.intervalMinutes},ARRAY(SELECT value FROM jsonb_array_elements_text(${JSON.stringify(platforms)}::jsonb)),
    ARRAY(SELECT value FROM jsonb_array_elements_text(${JSON.stringify(rubrics)}::jsonb)),${data.instructions},${actor.id})
    ON CONFLICT DO NOTHING RETURNING id,status`)
  return saved.rows[0]??await existing()
}
