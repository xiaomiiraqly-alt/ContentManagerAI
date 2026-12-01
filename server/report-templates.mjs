import {sql} from 'drizzle-orm'
import {z} from 'zod'
export const templateNames={management:'Отчёт руководству',ministry:'Отчёт министерству',press:'Отчёт пресс-службы'}
const defaults={management:['plan','findings'],ministry:['plan','events','audience'],press:['plan','findings','audience','engagement','events','leaders']}
const keys=z.enum(['plan','findings','audience','engagement','events','leaders'])
export async function readTemplate(tx,org,audience,version){
  const found=(await tx.execute(sql`SELECT audience,version,title,sections FROM report_template_versions
    WHERE org_id=${org} AND audience=${audience} AND (${version??null}::int IS NULL OR version=${version??null})
    ORDER BY version DESC LIMIT 1`)).rows[0]
  if(version>0 && !found)return null
  return found??{audience,version:0,title:templateNames[audience],sections:defaults[audience]}
}
export function registerReportTemplates(app,db,user,fail){
  const path='/api/organizations/:id/report-templates/:audience'
  async function access(tx,req,actor,write){
    const org=req.params.id
    const role=(await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${org} AND user_id=${actor.id} FOR SHARE`)).rows[0]?.role
    if(!role || (write && !['editor','admin','approver'].includes(role)))fail(403,'Шаблон учреждения недоступен.')
    return {org,audience:z.enum(Object.keys(templateNames)).parse(req.params.audience),editable:['editor','admin','approver'].includes(role)}
  }
  app.get(path,async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{const {org,audience,editable}=await access(tx,req,actor,false)
      return {...await readTemplate(tx,org,audience),editable,versions:(await tx.execute(sql`SELECT version,title,updated_at FROM report_template_versions WHERE org_id=${org} AND audience=${audience} ORDER BY version DESC`)).rows}})
  })
  app.put(path,async req=>{
    const actor=await user(req),data=z.object({version:z.number().int().nonnegative(),title:z.string().trim().min(1).max(160),sections:z.array(keys).max(6).refine(a=>a.length===new Set(a).size)}).parse(req.body)
    return db.transaction(async tx=>{const {org,audience}=await access(tx,req,actor,true)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org}),hashtext(${audience}))`)
      const previous=await readTemplate(tx,org,audience)
      if(previous.version!==data.version)fail(409,'Шаблон уже изменён. Откройте актуальную версию.')
      await tx.execute(sql`INSERT INTO report_template_versions(org_id,audience,version,title,sections,updated_by)
        VALUES(${org},${audience},${data.version+1},${data.title},${JSON.stringify(data.sections)}::jsonb,${actor.id})`)
      return {version:data.version+1}
    })
  })
}
