import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {bankCandidates,fitsSeries} from './series-bank.mjs'
import {seriesBody} from '../src/series-body.js'

function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
export async function eligibleAssignee(tx,org,id) {
  const match=await tx.execute(sql`SELECT u.login FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND m.user_id=${id} AND NOT u.disabled AND m.role IN ('editor','admin','approver') FOR SHARE`)
  if(!match.rowCount) fail(422,'Выберите действующего сотрудника учреждения')
  return match.rows[0].login
}
export async function seriesTemplates(tx,org,scopes) {
  const rows=await tx.execute(sql`SELECT t.platform,t.org_id,t.scope,t.layout,t.tag,t.revision FROM channel_templates t
    JOIN jsonb_each_text(${JSON.stringify(scopes)}::jsonb) choice ON choice.key=t.platform AND choice.value=t.scope
    WHERE t.org_id=${org} FOR SHARE OF t`)
  if(rows.rows.length!==Object.keys(scopes).length) fail(422,'Выбранный шаблон недоступен учреждению')
  return Object.fromEntries(rows.rows.map(row=>[row.platform,row]))
}
function protectedPlanningSlot(org,platform,day) {
  return sql`EXISTS(SELECT 1 FROM materials protected_post
    WHERE protected_post.org_id=${org} AND protected_post.planned_on=${day}::date
    AND (protected_post.content->>'planningLocked'='true' OR protected_post.content->>'status' IN ('ready','published'))
    AND coalesce(protected_post.content->'platforms',jsonb_build_array(protected_post.content->>'platform')) ? ${platform})`
}
export async function previewSeries(db,actor,org,from,to,onlyRule=null){
  const slots=(await db.execute(sql`SELECT s.id,s.title,series_part(s,d.day::date) AS part,s.tag,s.use_bank,s.body_template,s.platform,s.platforms,s.revision,s.post_time,(d.day::date)::text AS date FROM weekly_series s
    JOIN memberships m ON m.org_id=s.org_id CROSS JOIN generate_series(${from}::timestamp,${to}::timestamp,'1 day') d(day)
    WHERE m.user_id=${actor.id} AND s.org_id=${org} AND s.enabled AND (${onlyRule}::uuid IS NULL OR (s.id=${onlyRule}::uuid AND NOT EXISTS(SELECT 1 FROM series_automatic_runs run WHERE run.series_id=s.id AND run.day=d.day::date))) AND (s.starts_on IS NULL OR d.day::date>=s.starts_on) AND (s.ends_on IS NULL OR d.day::date<=s.ends_on) AND within_series_horizon(d.day::date,s.horizon_days) AND series_scheduled(s,d.day::date)
      AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(s.platforms) ch(platform) WHERE ${protectedPlanningSlot(sql`s.org_id`,sql`ch.platform`,sql`d.day`)})
      AND NOT EXISTS(SELECT 1 FROM planning_reserves r WHERE r.org_id=s.org_id AND s.platforms ? r.platform AND r.day=d.day::date)
      AND NOT EXISTS(SELECT 1 FROM materials p WHERE p.weekly_series_id=s.id AND p.series_date=d.day::date)
    ORDER BY d.day,s.title,s.id`)).rows
  if(!slots.some(slot=>slot.use_bank)) return slots
  const candidates=await bankCandidates(db,org)
  return slots.flatMap(slot=>{
    if(!slot.use_bank)return [slot]
    const index=candidates.findIndex(idea=>fitsSeries(idea,slot,slot.date))
    if(index<0)return []
    const [idea]=candidates.splice(index,1)
    return [{...slot,idea_id:idea.id,idea_revision:idea.revision,idea_title:idea.title}]
  })
}
export async function applySeries(db,actor,org,rows,automatic=false){
  return db.transaction(async tx=>{
    const member=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.org_id=${org} AND u.id=${actor.id} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
    if(!member || !['admin','editor','approver'].includes(member.role))fail(403,'Недостаточно прав для изменения плана')
    if(automatic && member.role!=='admin')fail(403,'Нет прав на автосоздание')
    await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org} FOR UPDATE`)
    const batch=randomUUID()
    const days=rows.map(row=>row.date).sort()
    await tx.execute(sql`INSERT INTO planning_batches(id,org_id,author,first_day,last_day) VALUES(${batch},${org},${actor.id},${days[0]},${days.at(-1)})`)
    let created=0
    for(const row of rows.sort((a,b)=>a.id.localeCompare(b.id)||a.date.localeCompare(b.date))) {
      const rule=(await tx.execute(sql`SELECT *,series_part(weekly_series,${row.date}::date) AS part FROM weekly_series WHERE id=${row.id} AND org_id=${org} AND enabled AND automation_for_channels('planning',org_id,platforms) AND revision=${row.revision}
        AND (starts_on IS NULL OR starts_on<=${row.date}::date) AND (ends_on IS NULL OR ends_on>=${row.date}::date) AND within_series_horizon(${row.date}::date,horizon_days) AND series_scheduled(weekly_series,${row.date}::date) FOR SHARE`)).rows[0]
      if(automatic && rule) {
        if(rule.automation_owner!==actor.id)fail(409,'Фоновое создание отключено')
        const marker=await tx.execute(sql`INSERT INTO series_automatic_runs VALUES(${rule.id},${row.date}) ON CONFLICT DO NOTHING RETURNING day`)
        if(!marker.rowCount)continue
      }
      if(!rule) fail(409,'Правило изменилось. Обновите предложения.')
      const reserved=await tx.execute(sql`SELECT 1 FROM planning_reserves WHERE org_id=${org} AND ${JSON.stringify(rule.platforms)}::jsonb ? platform AND day=${row.date}`)
      if(reserved.rowCount) fail(409,'Дата зарезервирована для оперативной публикации. Обновите предложения.')
      const protectedSlot=await tx.execute(sql`SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify(rule.platforms)}::jsonb) ch(platform) WHERE ${protectedPlanningSlot(org,sql`ch.platform`,row.date)}`)
      if(protectedSlot.rowCount) fail(409,'Слот занят закреплённой или согласованной публикацией. Обновите предложения.')
      const title=rule.part?(rule.title+' · '+rule.part).slice(0,180):rule.title
      const seriesInfo={seriesTitle:rule.title,sequencePart:rule.part ?? ''}
      const assignment=rule.assignee_id?{seriesAssigneeId:rule.assignee_id,seriesAssigneeLogin:await eligibleAssignee(tx,org,rule.assignee_id)}:{}
      const seriesLayouts=await seriesTemplates(tx,org,rule.template_scopes)
      if(rule.use_bank) {
        const existing=await tx.execute(sql`SELECT id FROM materials WHERE weekly_series_id=${rule.id} AND series_date=${row.date}`)
        if(existing.rowCount)continue
        const idea=(await bankCandidates(tx,org)).find(i=>i.id===row.idea_id && i.revision===row.idea_revision && fitsSeries(i,rule,row.date))
        if(!idea)fail(409,'Идея изменилась или недоступна. Обновите предложения.')
        const content={...idea.content,...assignment,...seriesInfo,seriesLayouts:{...idea.content.seriesLayouts,...seriesLayouts},date:row.date,time:rule.post_time || idea.content.time || ''}
        const changed=await tx.execute(sql`UPDATE materials SET planned_on=${row.date},weekly_series_id=${rule.id},series_date=${row.date},
          content=${JSON.stringify(content)}::jsonb,revision=revision+1 WHERE id=${idea.id} AND revision=${idea.revision} AND planned_on IS NULL RETURNING revision`)
        if(!changed.rowCount)fail(409,'Идея уже изменена')
        await tx.execute(sql`INSERT INTO planned_idea_moves(batch_id,material_id,applied_revision,original_series_content)
          VALUES(${batch},${idea.id},${changed.rows[0].revision},${JSON.stringify(idea.content)}::jsonb)`)
        created++
        continue
      }
      const post={...assignment,...seriesInfo,seriesLayouts,organization:org,title,tag:rule.tag,date:row.date,time:rule.post_time || '',body:seriesBody({...rule,title},row.date),status:'draft',placed:[],platforms:rule.platforms}
      const result=await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,planned_on,weekly_series_id,series_date,planning_batch_id,content)
        VALUES(${randomUUID()},${org},${title},${post.body},${row.date},${row.id},${row.date},${batch},${JSON.stringify(post)}::jsonb)
        ON CONFLICT(weekly_series_id,series_date) DO NOTHING`)
      created+=Number(result.rowCount)
    }
    if(created) await tx.execute(sql`UPDATE planning_batches SET created_count=${created} WHERE id=${batch}`)
    else await tx.execute(sql`DELETE FROM planning_batches WHERE id=${batch}`)
    return {created}
  })
}

export async function reviseSeriesDrafts(tx,org,rule,scope){
  if(scope==='rule')return 0
  await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org} FOR UPDATE`)
  const rows=(await tx.execute(sql`SELECT p.id,p.revision,p.content,p.series_date::text AS day,
    series_part(s,p.series_date) AS part,series_scheduled(s,p.series_date) AND (s.starts_on IS NULL OR p.series_date>=s.starts_on) AND (s.ends_on IS NULL OR p.series_date<=s.ends_on) AS fits FROM materials p JOIN weekly_series s ON s.id=p.weekly_series_id
    WHERE p.org_id=${org} AND s.id=${rule.id} AND p.planning_batch_id IS NOT NULL
    AND p.content->>'status'='draft' AND p.content->>'planningLocked' IS DISTINCT FROM 'true'
    AND p.revision::text=coalesce(p.content->>'seriesManagedRevision','1')
    AND (${scope}='all' OR p.series_date>=(now() AT TIME ZONE 'Europe/Moscow')::date)
    AND NOT EXISTS(SELECT 1 FROM material_approvals a WHERE a.material_id=p.id) ORDER BY p.series_date,p.id FOR UPDATE OF p`)).rows
  const layouts=await seriesTemplates(tx,org,rule.template_scopes)
  const assignee=rule.assignee_id?await eligibleAssignee(tx,org,rule.assignee_id):null
  for(const p of rows){
    if(!p.fits){
      const next=(await tx.execute(sql`SELECT d::date::text AS day,series_part(s,d::date) AS part FROM weekly_series s
        CROSS JOIN LATERAL generate_series(greatest(coalesce(s.starts_on,${p.day}::date-366),CASE WHEN ${scope}='future'
          THEN (now() AT TIME ZONE 'Europe/Moscow')::date ELSE ${p.day}::date-3660 END)::timestamp,
          least(coalesce(s.ends_on,${p.day}::date+3660),greatest(coalesce(s.starts_on,${p.day}::date),${p.day}::date)+3660)::timestamp,'1 day') d
        WHERE s.id=${rule.id} AND series_scheduled(s,d::date)
        AND NOT EXISTS(SELECT 1 FROM materials x WHERE x.weekly_series_id=s.id AND x.series_date=d::date)
        AND NOT EXISTS(SELECT 1 FROM planning_reserves r WHERE r.org_id=${org} AND r.day=d::date AND s.platforms ? r.platform)
        AND NOT EXISTS(SELECT 1 FROM materials x WHERE x.org_id=${org} AND x.planned_on=d::date
         AND (x.content->>'planningLocked'='true' OR x.content->>'status' IN ('ready','published'))
         AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(s.platforms) ch WHERE x.content->'platforms' ? ch.value))
        ORDER BY abs(d::date-${p.day}::date),d LIMIT 1`)).rows[0]
      if(!next)fail(409,'В изменённом расписании нет свободной даты для выпуска. Измените период или область применения.')
      const marker=await tx.execute(sql`DELETE FROM series_automatic_runs WHERE series_id=${rule.id} AND day=${p.day}`)
      if(marker.rowCount)await tx.execute(sql`INSERT INTO series_automatic_runs VALUES(${rule.id},${next.day}) ON CONFLICT DO NOTHING`)
      p.day=next.day;p.part=next.part
    }
    const title=p.part?(rule.title+' · '+p.part).slice(0,180):rule.title
    const body=seriesBody({...rule,title},p.day)
    const content={...p.content,date:p.day,title,body,tag:rule.tag,time:rule.post_time||'',platforms:rule.platforms,
      seriesTitle:rule.title,sequencePart:p.part??'',seriesLayouts:layouts,seriesAssigneeLogin:assignee,
      seriesAssigneeId:rule.assignee_id,seriesManagedRevision:p.revision+1}
    await tx.execute(sql`UPDATE materials SET planned_on=${p.day},series_date=${p.day},title=${title},body=${body},content=${JSON.stringify(content)}::jsonb,revision=revision+1 WHERE id=${p.id}`)
  }
  return rows.length
}
