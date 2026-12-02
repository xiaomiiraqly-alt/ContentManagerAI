import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {planIdeas} from './idea-plan.mjs'

const choice=z.object({time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),id:z.uuid(),date:z.iso.date(),revision:z.number().int().positive()})
const scopedOptions=z.object({pins:z.array(choice).max(500).default([]),excluded:z.array(z.uuid()).max(500).default([]),
  preferred:z.array(z.uuid()).max(120).default([]),mode:z.enum(['ideas','reschedule']).default('ideas'),dailyLimit:z.coerce.number().int().min(1).max(50).default(1),
  platform:z.string().max(64).optional(),tag:z.string().max(120).optional()})
const window=z.object({options:z.record(z.string(),scopedOptions).optional(),from:z.iso.date(),to:z.iso.date(),organizations:z.array(z.string().min(1).max(64)).min(1).max(12)
 .refine(ids=>new Set(ids).size===ids.length),selected:z.array(choice.extend({org:z.string()})).min(1).max(500).optional()})
 .refine(v=>v.from<=v.to && Date.parse(v.to)-Date.parse(v.from)<=366*86400000)

export async function scheduleIdeas(tx,actor,org,from,to,options,selected,access,fail){
    await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org} FOR UPDATE`)
    await access(tx,actor,org,true)
    const current=await planIdeas(tx,org,from,to,options)
    if(options.pins?.some(p=>!current.some(c=>c.id===p.id && c.date===p.date && c.revision===p.revision)))fail(409,'Сохранённая строка изменилась. Обновите период.')
    const batch=randomUUID(),days=selected.map(r=>r.date).sort()
    await tx.execute(sql`INSERT INTO planning_batches(id,org_id,author,first_day,last_day,created_count) VALUES(${batch},${org},${actor.id},${days[0]},${days.at(-1)},${selected.length})`)
    for(const row of selected) {
      const proposal=current.find(r=>r.id===row.id && r.date===row.date && r.revision===row.revision)
      if(!proposal) fail(409,'План изменился. Обновите предложения.')
      const before=row.time?(await tx.execute(sql`SELECT content FROM materials WHERE id=${row.id} AND org_id=${org} AND weekly_series_id IS NULL FOR UPDATE`)).rows[0]:null
      const newTime=before&&!before.content.time?row.time:null
      const result=await tx.execute(sql`UPDATE materials SET planned_on=${row.date},content=jsonb_set(content,'{date}',to_jsonb(${row.date}::text))
        || CASE WHEN ${newTime}::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('time',${newTime}::text) END,revision=revision+1
        WHERE id=${row.id} AND org_id=${org} AND revision=${row.revision} AND planned_on IS NOT DISTINCT FROM ${proposal.previousDay}::date RETURNING revision`)
      if(!result.rowCount) fail(409,'Идея изменилась. Обновите предложения.')
      if(newTime)await tx.execute(sql`INSERT INTO planned_idea_moves(batch_id,material_id,applied_revision,previous_day,original_series_content)
        VALUES(${batch},${row.id},${result.rows[0].revision},${proposal.previousDay},${JSON.stringify(before.content)}::jsonb)`)
      else await tx.execute(sql`INSERT INTO planned_idea_moves(batch_id,material_id,applied_revision,previous_day) VALUES(${batch},${row.id},${result.rows[0].revision},${proposal.previousDay})`)
    }
    return {scheduled:selected.length}
}
export function registerJointPlan(app,db,user,access,fail){
  app.post('/api/joint-plan/:operation',async req=>{
    const op=z.enum(['preview','apply']).parse(req.params.operation)
    const actor=await user(req),v=window.parse(req.body)
    if(op==='apply' && (!v.selected?.length || v.selected.some(r=>!v.organizations.includes(r.org))))fail(422,'Выберите строки доступных организаций.')
    return db.transaction(async tx=>{
      const rows=[]
      let scheduled=0
      for(const org of v.organizations.toSorted()){
        await access(tx,actor,org,op==='apply')
        const scope=v.options?.[org]||{},options={...scope,exclude:(scope.excluded||[]).join(','),prefer:(scope.preferred||[]).join(',')}
        if(op==='preview'){
          const preview=await planIdeas(tx,org,v.from,v.to,options)
          if(scope.pins?.some(p=>!preview.some(c=>c.id===p.id && c.date===p.date && c.revision===p.revision)))fail(409,'Сохранённая строка изменилась. Обновите период.')
          rows.push(...preview.map(r=>({...r,org})))
        }
        else {
          const selected=v.selected.filter(r=>r.org===org)
          if(selected.length)scheduled+=(await scheduleIdeas(tx,actor,org,v.from,v.to,options,selected,access,fail)).scheduled
        }
      }
      return op==='preview'?rows:{scheduled}
    })
  })
}
