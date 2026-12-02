import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

export const dataClass=z.enum(['internal','public','restricted'])
export const sensitivityFlags=z.array(z.enum(['personal','minor','restricted','habitat'])).max(4)
const classifications={internal:1,public:0,restricted:2}
import {detectSensitivity} from '../src/sensitivity.js'
export {detectSensitivity} from '../src/sensitivity.js'
const idsOf=p=>[...new Set([p.imageAssetId,...Object.values(p.channelFiles??{}).flatMap(files=>files.map(file=>file.id))].filter(Boolean))]
async function lineage(db,org,ids){
  if(!ids.length)return []
  return (await db.execute(sql`WITH RECURSIVE sources(id) AS (
    SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
    UNION SELECT parents.id FROM sources s JOIN assets a ON a.id=s.id AND a.org_id=${org}
    CROSS JOIN LATERAL (SELECT a.source_asset_id AS id UNION SELECT v.source_id FROM visual_asset_sources v WHERE v.asset_id=a.id) parents WHERE parents.id IS NOT NULL)
    SELECT s.id,a.data_class,a.policy_revision,a.sensitivity_flags FROM sources s LEFT JOIN assets a ON a.id=s.id AND a.org_id=${org} ORDER BY s.id`)).rows
}
export async function externalAssetAllowed(db,org,id){
  const assets=await lineage(db,org,[id])
  return assets.length>0 && assets.every(a=>a.data_class==='public'&&!a.sensitivity_flags?.length)
}
function publicationFields(row){
  const p=row.content
  return {title:row.title,body:row.body,versions:p.versions??{},hashtags:p.hashtags??'',signature:p.signature??'',rubricSignature:p.rubricSignature??'',
    image:p.image??'',imageAssetId:p.imageAssetId??null,channelFiles:p.channelFiles??{},platforms:p.platforms??[],
    dataClass:p.dataClass??'internal',sensitivityFlags:p.sensitivityFlags??[]}
}
export async function assessDisclosure(db,row){
  const fields=publicationFields(row), assets=await lineage(db,row.org_id,idsOf(fields))
  const flags=[...new Set([...fields.sensitivityFlags,...detectSensitivity([fields.title,fields.body,...Object.values(fields.versions),fields.hashtags,fields.signature,fields.rubricSignature,
    ...Object.values(fields.channelFiles).flat().map(x=>x.caption)].join('\n')),...assets.flatMap(a=>a.sensitivity_flags??[])])].sort()
  const restricted=fields.dataClass==='restricted'||assets.some(a=>!a.data_class||a.data_class==='restricted')
  const digest=createHash('sha256').update(JSON.stringify([fields,assets])).digest('hex')
  const decision=flags.length && !restricted?(await db.execute(sql`SELECT d.reason,d.decided_at,u.login FROM disclosure_decisions d JOIN users u ON u.id=d.approved_by
    WHERE material_id=${row.id} AND digest=${digest}`)).rows[0]??null:null
  return {digest,flags,restricted,decision,allowed:!restricted&&(!flags.length||Boolean(decision))}
}
export async function ensurePublicationAllowed(db,row,fail){
  const state=await assessDisclosure(db,row)
  if(!state.allowed)fail(409,state.restricted?'Публикация ограничена классом материала или исходного файла.':'Перед выпуском зафиксируйте решение по чувствительным сведениям в редакторе.')
}
async function materialProcessingClass(db,org,id){
  const row=(await db.execute(sql`SELECT id,org_id,title,body,content FROM materials WHERE id=${id} AND org_id=${org}`)).rows[0]
  if(!row)return 'restricted'
  const fields=publicationFields(row)
  if(fields.dataClass==='restricted'||fields.sensitivityFlags.length||detectSensitivity([fields.title,fields.body,...Object.values(fields.versions)].join('\n')).length)return 'restricted'
  const ids=[...new Set([...(row.content.intakeAssetIds??[]),row.content.intakeAssetId,...idsOf(row.content)].filter(Boolean))]
  const sources=await lineage(db,org,ids)
  if(sources.some(a=>!a.data_class||a.data_class==='restricted'||a.sensitivity_flags?.length))return 'restricted'
  return fields.dataClass==='public'&&sources.every(a=>a.data_class==='public')?'public':'internal'
}
export async function externalMaterialAllowed(db,org,id){
  return Boolean(id)&&await materialProcessingClass(db,org,id)==='public'
}
async function scopedMaterial(db,userId,id,lock=false){
  return (await db.execute(sql`SELECT p.id,p.org_id,p.title,p.body,p.content,p.revision,m.role FROM materials p
    JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${userId} JOIN users u ON u.id=m.user_id AND NOT u.disabled
    WHERE p.id=${id} ${lock?sql`FOR UPDATE OF p FOR SHARE OF m,u`:sql``}`)).rows[0]
}
export async function assertCurrentPublication(db,id,fail){
  const row=(await db.execute(sql`SELECT id,org_id,title,body,content FROM materials WHERE id=${id}`)).rows[0]
  if(!row)fail(404,'Материал недоступен.')
  await ensurePublicationAllowed(db,row,fail)
}
export async function checkPublicationAsset(db,row,actorId,materialId,fail){
  const linked=await lineage(db,row.org_id,[row.id])
  if(linked.some(a=>!a.data_class||a.data_class==='restricted'))fail(409,'Выдача копии ограничена классом файла.')
  if(!materialId&&!linked.some(a=>a.sensitivity_flags?.length))return
  const post=materialId?await scopedMaterial(db,actorId,z.uuid().parse(materialId),false):null
  if(!post || post.org_id!==row.org_id || !idsOf(post.content).includes(row.id))fail(409,'Выберите материал с решением о публикации вложения.')
  await ensurePublicationAllowed(db,post,fail)
}
export async function tagAiOperation(tx,input,allowed){
  let level=allowed?'public':'internal'
  if(detectSensitivity([input.body,input.title,input.query].filter(Boolean).join('\n')).length)level='restricted'
  if(input.materialId){
    const materialClass=await materialProcessingClass(tx,input.organization,input.materialId)
    if(classifications[materialClass]>classifications[level])level=materialClass
  }
  const refs=(input.evidence??[]).map(s=>s.knowledgeRef).filter(Boolean)
  if(refs.length){
    const restricted=(await tx.execute(sql`SELECT 1 FROM knowledge_version_processing_policy k JOIN knowledge_documents d ON d.id=k.document_id
      JOIN jsonb_array_elements(${JSON.stringify(refs)}::jsonb) r ON k.document_id=(r->>'documentId')::uuid AND k.revision=(r->>'revision')::int
      WHERE k.data_class='restricted' LIMIT 1`)).rowCount
    if(restricted)level='restricted'
  }
  await tx.execute(sql`SELECT set_config('cm.ai_subject',${input.materialId??''},true),set_config('cm.ai_class',${level},true)`)
}
export function registerDataPolicy(app,db,user,fail){
  app.get('/api/posts/:id/disclosure',async req=>{
    const actor=await user(req), id=z.uuid().parse(req.params.id)
    const row=await scopedMaterial(db,actor.id,id)
    if(!row)fail(404,'Материал недоступен.')
    return {...await assessDisclosure(db,row),revision:row.revision}
  })
  app.post('/api/posts/:id/disclosure',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const {digest,reason,revision}=z.strictObject({digest:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(4).max(1000),revision:z.int().positive()}).parse(req.body)
    return db.transaction(async tx=>{
      const row=await scopedMaterial(tx,actor.id,id,true)
      if(!['approver','admin'].includes(row?.role))fail(403,'Для решения нужны права согласования.')
      const assessment=await assessDisclosure(tx,row)
      if(row.revision!==revision||digest!==assessment.digest||assessment.restricted||!assessment.flags.length)fail(409,'Состав выпуска изменился или выпуск запрещён.')
      await tx.execute(sql`INSERT INTO disclosure_decisions(material_id,digest,approved_by,reason) VALUES(${id},${digest},${actor.id},${reason}) ON CONFLICT DO NOTHING`)
      return {...await assessDisclosure(tx,row),revision:row.revision}
    })
  })
  async function asset(tx,actor,id,lock){
    const row=(await tx.execute(sql`SELECT a.data_class AS "dataClass",a.sensitivity_flags AS flags,a.policy_revision AS revision,m.role FROM assets a
      JOIN memberships m ON m.org_id=a.org_id AND m.user_id=${actor.id} WHERE a.id=${id} ${lock?sql`FOR UPDATE OF a FOR SHARE OF m`:sql``}`)).rows[0]
    if(!row)fail(404,'Файл недоступен.')
    return row
  }
  app.get('/api/assets/:id/policy',async req=>asset(db,await user(req),z.uuid().parse(req.params.id),false))
  app.put('/api/assets/:id/policy',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const input=z.strictObject({dataClass,flags:sensitivityFlags,revision:z.int().positive()}).parse(req.body)
    return db.transaction(async tx=>{
      const old=await asset(tx,actor,id,true)
      if(!['admin','approver','editor'].includes(old.role))fail(403,'Недостаточно прав для классификации.')
      if(old.revision!==input.revision)fail(409,'Класс файла изменился, обновите данные.')
      if(classifications[input.dataClass]<classifications[old.dataClass]&& !['admin','approver'].includes(old.role))fail(403,'Снижение ограничений требует согласования.')
      await tx.execute(sql`UPDATE assets SET data_class=${input.dataClass},sensitivity_flags=ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(input.flags)])}::jsonb)),policy_revision=policy_revision+1 WHERE id=${id}`)
      return asset(tx,actor,id,false)
    })
  })
}
