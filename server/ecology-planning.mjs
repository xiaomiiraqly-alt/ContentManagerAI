import {steps,ecologyIssues,registerEcologySeries} from './ecology-series.mjs'
import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {externalSourceUrl} from './knowledge-citations.mjs'

const input=z.strictObject({id:z.uuid(),title:z.string().trim().min(1).max(180),date:z.iso.date(),end:z.union([z.literal(''),z.iso.date()]),
  lead:z.coerce.number().int().min(0).max(365),sourceDate:z.iso.date(),url:externalSourceUrl,excerpt:z.string().trim().min(1).max(4000),
  region:z.string().trim().max(180),rubric:z.string().trim().min(1).max(120),kind:z.string().trim().min(1).max(120),automatic:z.boolean(),series:steps.default([])
}).refine(v=>!v.end || v.end>=v.date)

export function registerEcologyPlanning(app,db,user,access,fail){
  registerEcologySeries(app,db,user,access,fail)
  app.post('/api/organizations/:org/ecology',async req=>{
    const v=input.parse(req.body),actor=await user(req),org=req.params.org
    return db.transaction(async tx=>{
      await access(tx,actor,org,true)
      if(v.automatic && !(await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin' FOR SHARE`)).rowCount)
        fail(403,'Автосоздание настраивает владелец.')
      const result=await tx.execute(sql`INSERT INTO ecology_dates(id,org_id,title,event_date,end_on,lead_days,source_url,source_excerpt,
        source_date,region,rubric,event_kind,automation_owner,series_steps) VALUES(${v.id},${org},${v.title},${v.date},nullif(${v.end},'')::date,${v.lead},
        ${v.url},${v.excerpt},${v.sourceDate},${v.region},${v.rubric},${v.kind},${v.automatic?actor.id:null},${JSON.stringify(v.series)}::jsonb) ON CONFLICT DO NOTHING RETURNING id`)
      if(!result.rowCount)fail(409,'Событие уже создано.')
      return result.rows[0]
    })
  })
}

export async function createEcologyDraft(tx,row){
  if(row.material_id)return {id:row.material_id}
  const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${row.org_id} AND automation_allowed('planning',org_id,id) ORDER BY (platform='telegram') DESC,id LIMIT 1`)).rows[0]
  if(!channel)throw Object.assign(new Error('У организации нет доступного канала.'),{statusCode:422})
  const id=randomUUID(),post={organization:row.org_id,title:row.title,body:'',tag:row.rubric||'Экологический календарь',date:'',time:'',
    eventDate:row.day,status:'draft',placed:[],platforms:[channel.platform],sources:[{id:randomUUID(),url:row.source_url,date:row.cited,excerpt:row.source_excerpt}]}
  await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content) VALUES(${id},${row.org_id},${row.title},'',${JSON.stringify(post)}::jsonb)`)
  await tx.execute(sql`UPDATE ecology_dates SET material_id=${id} WHERE id=${row.id}`)
  return {id}
}
export async function generateDueEcology(db){
  return db.transaction(async tx=>{
    const {rows}=await tx.execute(sql`SELECT e.*,event_date::text AS day,source_date::text AS cited FROM ecology_dates e
      JOIN memberships m ON m.org_id=e.org_id AND m.user_id=e.automation_owner AND m.role='admin'
      JOIN users u ON u.id=m.user_id AND NOT u.disabled
      WHERE (e.material_id IS NULL OR jsonb_array_length(e.series_steps)>(SELECT count(*) FROM ecology_series_issues i WHERE i.event_id=e.id)) AND (now() AT TIME ZONE 'Europe/Moscow')::date BETWEEN e.event_date-e.lead_days AND coalesce(e.end_on,e.event_date)
      AND EXISTS(SELECT 1 FROM process_worker_control WHERE singleton AND NOT paused)
      AND EXISTS(SELECT 1 FROM channels WHERE org_id=e.org_id)
      ORDER BY e.event_date,e.id LIMIT 30 FOR UPDATE OF e SKIP LOCKED FOR SHARE OF m,u`)
    for(const row of rows){await ecologyIssues(tx,row);await createEcologyDraft(tx,row)}
    return rows.length
  })
}
