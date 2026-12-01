import {researchFeedCandidate,planFeedDrafts} from './autonomous-feed.mjs'
import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {z} from 'zod'

const defaults={enabled:false,intervalHours:24,horizonDays:7,dailyTarget:1,action:'observe',revision:0}
const fields=sql`enabled,interval_hours AS "intervalHours",horizon_days AS "horizonDays",daily_target AS "dailyTarget",action,revision`
const runFields=sql`id,started_at AS "startedAt",trigger,action,status,reason,days`
const settings=z.object({enabled:z.boolean(),intervalHours:z.number().int().min(1).max(168),horizonDays:z.number().int().min(1).max(31),
  dailyTarget:z.number().int().min(1).max(20),action:z.enum(['observe','schedule-drafts','event-drafts','feed-drafts']),revision:z.number().int().nonnegative()})

async function role(tx,org,id){
  return (await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND m.user_id=${id} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]?.role
}

async function applyRule(tx,org,trigger,actor=null){
  const rule=(await tx.execute(sql`SELECT *,last_run_at IS NULL OR last_run_at+interval_hours*interval '1 hour'<=now() AS due
    FROM autonomous_plan_rules WHERE org_id=${org} FOR UPDATE`)).rows[0]
  if(!rule?.enabled || (trigger==='timer' && !rule.due))return null
  const allowed=await role(tx,org,rule.owner_id)
  const gate=(await tx.execute(sql`SELECT paused OR NOT automation_allowed('planning',${org}) AS paused FROM process_worker_control WHERE singleton FOR SHARE`)).rows[0]
  const reason=allowed!=='admin'?'У владельца правила нет прав администратора':gate?.paused!==false?'Включена общая пауза':''
  const days=[]
  if(!reason){
    if(rule.action!=='observe') {
      // The reserve and weekly-series writers take this same organization lock.
      await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR NO KEY UPDATE`)
    }
    const schedule=await tx.execute(sql`SELECT day::text AS date,count(m.id)::int AS planned
      FROM (SELECT (now() AT TIME ZONE 'Europe/Moscow')::date+n AS day FROM generate_series(0,${rule.horizon_days}::int-1) n) span
      LEFT JOIN materials m ON m.org_id=${org} AND m.planned_on=span.day GROUP BY day ORDER BY day`)
    for(const {date,planned} of schedule.rows){
      const needed=Math.max(0,rule.daily_target-planned)
      let materials=[]
      if(needed && rule.action==='schedule-drafts'){
        const moved=await tx.execute(sql`WITH available AS (
          SELECT p.id,p.revision FROM materials p WHERE p.org_id=${org} AND automation_for_channels('planning',p.org_id,p.content->'platforms') AND p.planned_on IS NULL AND p.weekly_series_id IS NULL
          AND p.event_id IS NULL AND p.planning_batch_id IS NULL AND p.archive_source_id IS NULL
          AND coalesce(p.content->>'date','')='' AND p.content->>'status'='draft'
          AND coalesce(p.content->>'eventDate','') IN ('',${date})
          AND p.content->>'planningLocked' IS DISTINCT FROM 'true' AND coalesce(trim(p.content->>'sourceConflict'),'')=''
          AND NOT EXISTS(SELECT 1 FROM material_approvals a WHERE a.material_id=p.id)
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(coalesce(p.content->'platforms',
              jsonb_build_array(coalesce(p.content->>'platform','telegram')))) target(platform)
            WHERE EXISTS (SELECT 1 FROM planning_reserves r WHERE r.org_id=p.org_id
              AND r.day=${date}::date AND r.platform=target.platform)
            OR EXISTS (SELECT 1 FROM materials fixed WHERE fixed.org_id=p.org_id AND fixed.planned_on=${date}::date
              AND (fixed.content->>'planningLocked'='true' OR fixed.content->>'status' IN ('ready','published'))
              AND coalesce(fixed.content->'platforms',jsonb_build_array(coalesce(fixed.content->>'platform','telegram'))) ? target.platform)
          )
          ORDER BY p.id LIMIT ${needed} FOR UPDATE OF p SKIP LOCKED)
          UPDATE materials m SET planned_on=${date}::date,revision=m.revision+1,
            content=jsonb_set(m.content,'{date}',to_jsonb(${date}::text)) FROM available a
          WHERE m.id=a.id AND m.revision=a.revision AND m.planned_on IS NULL RETURNING m.id`)
        materials=moved.rows.map(row=>row.id)
      }
      if(needed && rule.action==='event-drafts'){
        const platform=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} AND automation_allowed('planning',org_id,id) ORDER BY platform LIMIT 1`)).rows[0]?.platform
        const events=(await tx.execute(sql`SELECT e.* FROM production_events e WHERE e.org_id=${org} AND e.event_date=${date}::date
          AND NOT EXISTS(SELECT 1 FROM autonomous_event_drafts l WHERE l.event_id=e.id)
          AND NOT EXISTS(SELECT 1 FROM planning_reserves r WHERE r.org_id=e.org_id AND r.day=e.event_date AND r.platform=${platform||''})
          ORDER BY e.id LIMIT ${needed} FOR UPDATE OF e`)).rows
        for(const e of platform?events:[]){
          const id=randomUUID(),content={organization:org,title:e.title,editorialBrief:e.description,body:'',status:'draft',platforms:[platform],date,time:'',sources:[]}
          await tx.execute(sql`INSERT INTO materials(id,org_id,title,content,planned_on) VALUES(${id},${org},${e.title},${JSON.stringify(content)}::jsonb,${date}::date)`)
          await tx.execute(sql`INSERT INTO production_event_materials(event_id,material_id) VALUES(${e.id},${id})`)
          await tx.execute(sql`INSERT INTO autonomous_event_drafts(event_id,material_id) VALUES(${e.id},${id})`)
          materials.push(id)
        }
      }
      if(needed && rule.action==='feed-drafts')materials=await planFeedDrafts(tx,org,rule.owner_id,date,needed)
      days.push({date,planned,assigned:materials.length,remaining:needed-materials.length,materials})
    }
  }
  const run=(await tx.execute(sql`INSERT INTO autonomous_plan_runs(id,org_id,requested_by,rule_revision,trigger,action,status,reason,days)
    VALUES(${randomUUID()},${org},${actor??rule.owner_id},${rule.revision},${trigger},${rule.action},${reason?'skipped':'done'},${reason},${JSON.stringify(days)}::jsonb)
    RETURNING ${runFields}`)).rows[0]
  await tx.execute(sql`UPDATE autonomous_plan_rules SET last_run_at=now() WHERE org_id=${org}`)
  return run
}

export function registerAutonomousPlans(app,db,user,fail){
  const path='/api/organizations/:id/autonomous-plan'
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      const permission=await role(tx,org,actor.id)
      if(!permission)fail(403,'Нет доступа к учреждению')
      const rule=(await tx.execute(sql`SELECT ${fields} FROM autonomous_plan_rules WHERE org_id=${org}`)).rows[0]??defaults
      const runs=(await tx.execute(sql`SELECT ${runFields} FROM autonomous_plan_runs WHERE org_id=${org} ORDER BY started_at DESC,id DESC LIMIT 25`)).rows
      const gate=(await tx.execute(sql`SELECT paused FROM process_worker_control WHERE singleton`)).rows[0]
      return {rule,runs,editable:permission==='admin',paused:gate?.paused!==false}
    })
  })
  app.put(path,async req=>{
    const actor=await user(req),org=req.params.id,v=settings.parse(req.body)
    return db.transaction(async tx=>{
      if(await role(tx,org,actor.id)!=='admin')fail(403,'Требуются права администратора учреждения')
      const result=v.revision===0?await tx.execute(sql`INSERT INTO autonomous_plan_rules(org_id,owner_id,enabled,interval_hours,horizon_days,daily_target,action)
        VALUES(${org},${actor.id},${v.enabled},${v.intervalHours},${v.horizonDays},${v.dailyTarget},${v.action}) ON CONFLICT DO NOTHING RETURNING ${fields}`):
        await tx.execute(sql`UPDATE autonomous_plan_rules SET owner_id=${actor.id},enabled=${v.enabled},interval_hours=${v.intervalHours},
          horizon_days=${v.horizonDays},daily_target=${v.dailyTarget},action=${v.action},revision=revision+1,last_run_at=NULL
          WHERE org_id=${org} AND revision=${v.revision} RETURNING ${fields}`)
      if(!result.rowCount)fail(409,'Настройка изменилась. Обновите правило.')
      return {rule:result.rows[0]}
    })
  })
  app.post(path+'/run',async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      if(await role(tx,org,actor.id)!=='admin')fail(403,'Требуются права администратора учреждения')
      const run=await applyRule(tx,org,'manual',actor.id)
      if(!run)fail(409,'Сначала включите правило')
      return run
    })
  })
}

export async function registerAutonomousWorker(boss,pool){
  const queue='autonomous-plans',db=drizzle(pool)
  await boss.createQueue('feed-source-research')
  await boss.work('feed-source-research',{batchSize:1},()=>researchFeedCandidate(db))
  await boss.schedule('feed-source-research','* * * * *')
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    const due=(await db.execute(sql`SELECT org_id FROM autonomous_plan_rules WHERE enabled
      AND (last_run_at IS NULL OR last_run_at+interval_hours*interval '1 hour'<=now()) ORDER BY org_id`)).rows
    const errors=[]
    for(const {org_id} of due){
      try{await db.transaction(tx=>applyRule(tx,org_id,'timer'))}
      catch(error){errors.push(error)}
    }
    if(errors.length)throw new AggregateError(errors,'Ошибка автопланирования')
  })
  await boss.schedule(queue,'*/5 * * * *')
}
