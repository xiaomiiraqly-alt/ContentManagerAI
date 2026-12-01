import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {externalSourceUrl} from './knowledge-citation-url.mjs'

export const sharedDocument=org=>sql`(d.org_id=${org} OR ${org}=ANY(d.shared_with))`
export const activeDocument=org=>sql`${sharedDocument(org)} AND d.document_state='current' AND (d.valid_until IS NULL OR d.valid_until>=current_date)`
const policy=z.strictObject({revision:z.number().int().nonnegative(),sharedWith:z.array(z.string().min(1).max(128)).max(100),
  sourceDate:z.iso.date().nullable().optional(),validUntil:z.iso.date().nullable(),state:z.enum(['current','archived']),note:z.string().trim().max(1000)})
const kinds=['species','protection','territory','law','position','organization','date']
const entry=z.strictObject({revision:z.number().int().nonnegative(),kind:z.enum(kinds),name:z.string().trim().min(1).max(180),
  information:z.string().trim().min(1).max(3000),url:externalSourceUrl,checkedOn:z.iso.date(),validUntil:z.iso.date().nullable()})
  .refine(v=>!v.validUntil || v.validUntil>=v.checkedOn)
const reject=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
export function registerKnowledgePolicy(app,db,user,member){
  const base='/api/organizations/:id',refs=base+'/knowledge-references'
  app.put(base+'/knowledge-documents/:doc/policy',async req=>{
    const actor=await user(req),org=req.params.id,doc=z.uuid().parse(req.params.doc),v=policy.parse(req.body)
    const peers=[...new Set(v.sharedWith)].filter(id=>id!==org)
    return db.transaction(async tx=>{
      await member(tx,actor.id,org,true)
      const grants=await tx.execute(sql`SELECT org_id FROM memberships WHERE user_id=${actor.id} AND role='admin'
        AND (org_id=${org} OR org_id=ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(peers)}::jsonb)))) FOR SHARE`)
      if(!grants.rows.some(row=>row.org_id===org)||peers.some(id=>!grants.rows.some(row=>row.org_id===id)))reject(403,'Для изменения доступа нужны права администратора выбранных учреждений.')
      const result=await tx.execute(sql`UPDATE knowledge_documents SET shared_with=ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(peers)}::jsonb)),
        source_date=CASE WHEN ${v.sourceDate!==undefined} THEN ${v.sourceDate??null}::date ELSE source_date END,valid_until=${v.validUntil},document_state=${v.state},source_note=${v.note},policy_revision=policy_revision+1
        WHERE id=${doc} AND org_id=${org} AND policy_revision=${v.revision} RETURNING policy_revision AS revision`)
      if(!result.rowCount)reject(409,'Документ недоступен или его настройки изменились.')
      return result.rows[0]
    })
  })
  app.get(refs,async req=>{
    const actor=await user(req),org=req.params.id,q=z.string().trim().max(500).default('').parse(req.query.q)
    return db.transaction(async tx=>{
      await member(tx,actor.id,org)
      return (await tx.execute(sql`SELECT id,kind,name,information,source_url AS url,checked_on::text AS "checkedOn",valid_until::text AS "validUntil",revision,
        valid_until<current_date AS expired FROM editorial_reference_entries WHERE org_id=${org}
        AND (${q}='' OR position(lower(name) IN lower(${q}))>0 OR to_tsvector('russian',name||' '||information) @@ plainto_tsquery('russian',${q}))
        ORDER BY kind,name,id LIMIT 200`)).rows
    })
  })
  app.put(refs+'/:entry',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.entry),v=entry.parse(req.body)
    return db.transaction(async tx=>{
      await member(tx,actor.id,org,true)
      const old=(await tx.execute(sql`SELECT revision FROM editorial_reference_entries WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if((old?.revision??0)!==v.revision)reject(409,'Запись изменилась. Обновите справочник.')
      const values=await tx.execute(sql`INSERT INTO editorial_reference_entries(id,org_id,kind,name,information,source_url,checked_on,valid_until)
        VALUES(${id},${org},${v.kind},${v.name},${v.information},${v.url},${v.checkedOn},${v.validUntil})
        ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,name=excluded.name,information=excluded.information,source_url=excluded.source_url,
        checked_on=excluded.checked_on,valid_until=excluded.valid_until,revision=editorial_reference_entries.revision+1
        WHERE editorial_reference_entries.org_id=excluded.org_id AND editorial_reference_entries.revision=${v.revision} RETURNING id,revision`)
      if(!values.rowCount)reject(409,'Запись недоступна.')
      return values.rows[0]
    }).catch(error=>{if((error.cause?.code||error.code)==='23505')reject(409,'Такое название уже есть в этом разделе.');throw error})
  })
}
