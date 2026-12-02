import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
export const steps=z.array(z.strictObject({title:z.string().trim().min(1).max(100),offset:z.int().min(-365).max(365)})).max(32)
 .refine(rows=>rows.every((r,i)=>!i||r.offset>=rows[i-1].offset))
export async function ecologyIssues(tx,event){
  let previous=null,count=0
  for(const [index,part] of (event.series_steps||[]).entries()){
    const existing=(await tx.execute(sql`SELECT material_id FROM ecology_series_issues WHERE event_id=${event.id} AND position=${index}`)).rows[0]
    if(existing){previous=existing.material_id;continue}
    const day=new Date(Date.parse(event.day+'T00:00:00Z')+part.offset*86400000).toISOString().slice(0,10)
    const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${event.org_id} ORDER BY (platform='telegram') DESC,id LIMIT 1`)).rows[0]
    if(!channel)throw Object.assign(new Error('У события нет доступной площадки.'),{statusCode:422})
    const id=randomUUID(),title=(event.title+' · '+part.title).slice(0,180)
    const content={organization:event.org_id,title,date:day,time:'',tag:event.rubric,status:'draft',placed:[],platforms:[channel.platform],eventDate:event.day,
      seriesTitle:event.title,sequencePart:part.title,previousIssue:previous,ecologyEvent:event.id,
      sources:[{id:randomUUID(),url:event.source_url,date:event.cited,excerpt:event.source_excerpt}]}
    await tx.execute(sql`INSERT INTO materials(id,org_id,title,planned_on,content) VALUES(${id},${event.org_id},${title},${day},${JSON.stringify(content)}::jsonb)`)
    await tx.execute(sql`INSERT INTO ecology_series_issues VALUES(${event.id},${index},${id},${previous})`)
    previous=id;count++
  }
  return count
}
export function registerEcologySeries(app,db,user,access,fail){
 const path='/api/organizations/:org/ecology/:id/series'
 app.get(path+'/settings',async req=>{
  const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
  return db.transaction(async tx=>{await access(tx,actor,org);const row=(await tx.execute(sql`SELECT revision,(automation_owner IS NOT NULL) AS automatic FROM ecology_dates WHERE id=${id} AND org_id=${org}`)).rows[0]
   if(!row)fail(404,'Событие недоступно.');return row})
 })
 app.put(path+'/automatic',async req=>{
  const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id),v=z.object({enabled:z.boolean(),revision:z.int().positive()}).parse(req.body)
  return db.transaction(async tx=>{await access(tx,actor,org,true)
   if(!(await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND role='admin' AND user_id=${actor.id} FOR SHARE`)).rowCount)fail(403,'Автоподготовку настраивает владелец.')
   const result=await tx.execute(sql`UPDATE ecology_dates SET revision=revision+1,automation_owner=${v.enabled?actor.id:null} WHERE id=${id} AND org_id=${org} AND revision=${v.revision} RETURNING revision`)
   if(!result.rowCount)fail(409,'Событие изменилось. Обновите список.');return result.rows[0]})
 })
 app.get(path,async req=>{
  const org=req.params.org,id=z.uuid().parse(req.params.id),actor=await user(req)
  return db.transaction(async tx=>{await access(tx,actor,org)
   return (await tx.execute(sql`SELECT p.id,p.title,p.planned_on::text AS day,i.previous_id FROM ecology_series_issues i JOIN ecology_dates e
    ON e.id=i.event_id AND e.org_id=${org} JOIN materials p ON p.id=i.material_id WHERE e.id=${id} ORDER BY position`)).rows
  })
 })
 app.post(path,async req=>{
  const org=req.params.org,id=z.uuid().parse(req.params.id),actor=await user(req)
  return db.transaction(async tx=>{await access(tx,actor,org,true)
   const e=(await tx.execute(sql`SELECT *,event_date::text AS day,source_date::text AS cited FROM ecology_dates WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
   if(!e)fail(404,'Событие недоступно.')
   return {created:await ecologyIssues(tx,e)}
  })
 })
}
