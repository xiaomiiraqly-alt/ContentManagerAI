import {createHash,randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
const input=z.strictObject({id:z.uuid(),items:z.array(z.object({id:z.uuid(),revision:z.number().int().positive()})).min(1).max(200),
  copy:z.boolean(),tag:z.string().trim().max(120).optional(),format:z.string().trim().max(120).optional(),
  date:z.union([z.literal(''),z.iso.date()]).optional()})
export function registerCalendarChanges(app,db,user,access,fail){
  app.post('/api/calendar-changes',async req=>{
    const actor=await user(req),v=input.parse(req.body)
    if(new Set(v.items.map(i=>i.id)).size!==v.items.length || (!v.copy && v.tag===undefined && v.format===undefined && v.date===undefined))
      fail(422,'Выберите разные материалы и укажите изменение.')
    const fp=createHash('sha256').update(JSON.stringify(v)).digest('hex')
    return db.transaction(async tx=>{
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${v.id},0))`)
      const prev=(await tx.execute(sql`SELECT * FROM calendar_changes WHERE id=${v.id}`)).rows[0]
      if(prev){if(prev.actor!==actor.id || prev.fingerprint!==fp)fail(409,'Идентификатор действия занят.');return prev.result}
      const materialIds=v.items.map(i=>i.id).sort()
      const rows=(await tx.execute(sql`SELECT id,org_id FROM materials WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(materialIds)}::jsonb)) ORDER BY id`)).rows
      if(rows.length!==v.items.length)fail(404,'Один из материалов недоступен.')
      for(const org of [...new Set(rows.map(r=>r.org_id))].sort()){
        await access(tx,actor,org,true);await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org} FOR UPDATE`)
      }
      const result={ids:[]}
      for(const item of [...v.items].sort((a,b)=>a.id.localeCompare(b.id))){
        const row=(await tx.execute(sql`SELECT id,org_id,title,body,content,planned_on::text AS day FROM materials WHERE id=${item.id} AND revision=${item.revision} FOR UPDATE`)).rows[0]
        if(!row || (!v.copy && (row.content.status!=='draft' || row.content.planningLocked)))fail(409,'Запись изменилась или защищена. Обновите предложения.')
        const content={...row.content},date=v.date??(v.copy?'':row.day||'')
        if(v.tag!==undefined)content.tag=v.tag
        if(v.format!==undefined)content.format=v.format
        content.date=date
        if(!date)content.time=''
        if(v.copy){
          const id=randomUUID()
          for(const k of ['id','revision','archiveOrigin','transferSchedule','eventId','eventTitle','eventFact','eventRevision','planningLocked','lastEditorSaveId',
            'seriesLayouts','seriesAssigneeLogin','seriesAssigneeId','sequencePart','approvedFiles','aiReviews'])delete content[k]
          Object.assign(content,{status:'draft',placed:[],title:('Копия · '+row.title).slice(0,180)})
          await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,planned_on,content) VALUES(${id},${row.org_id},${content.title},${row.body},nullif(${date},'')::date,${JSON.stringify(content)}::jsonb)`)
          await tx.execute(sql`INSERT INTO production_event_materials SELECT event_id,${id}::uuid FROM production_event_materials WHERE material_id=${row.id}`)
          await tx.execute(sql`INSERT INTO production_fact_materials SELECT event_id,fact_id,${id}::uuid FROM production_fact_materials WHERE material_id=${row.id}`)
          result.ids.push(id)
        }else{
          await tx.execute(sql`UPDATE materials SET planned_on=nullif(${date},'')::date,content=${JSON.stringify(content)}::jsonb,revision=revision+1 WHERE id=${row.id}`)
          result.ids.push(row.id)
        }
      }
      await tx.execute(sql`INSERT INTO calendar_changes VALUES(${v.id},${actor.id},${fp},${JSON.stringify(result)}::jsonb)`)
      return result
    })
  })
}
