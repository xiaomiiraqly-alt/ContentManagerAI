import {sql} from 'drizzle-orm'
export function registerCalendarContext(app,db,user){
 app.get('/api/calendar-context',async req=>{
  const actor=await user(req)
  const {rows}=await db.execute(sql`SELECT p.id,p.content->>'format' AS format,p.content->'platforms' AS platforms,
    ARRAY(SELECT DISTINCT login FROM (
      SELECT u.login FROM production_tasks t JOIN users u ON u.id=t.assignee WHERE t.material_id=p.id AND t.state<>'done'
      UNION SELECT u.login FROM revision_tasks t JOIN users u ON u.id=t.assignee WHERE t.material_id=p.id AND NOT t.closed
      UNION SELECT u.login FROM production_event_materials m JOIN production_events e ON e.id=m.event_id AND e.org_id=p.org_id
        JOIN users u ON u.id=e.owner_id WHERE m.material_id=p.id
      UNION SELECT p.content->>'seriesAssigneeLogin') s WHERE login IS NOT NULL ORDER BY login) AS people,
    ARRAY(SELECT e.title FROM production_event_materials m JOIN production_events e ON e.id=m.event_id AND e.org_id=p.org_id WHERE m.material_id=p.id ORDER BY e.title) AS events,
    ARRAY(SELECT DISTINCT title FROM (
      SELECT related.title FROM production_event_materials m JOIN production_event_materials s ON s.event_id=m.event_id
        JOIN materials related ON related.id=s.material_id AND related.org_id=p.org_id AND related.id<>p.id WHERE m.material_id=p.id
      UNION SELECT q.title FROM materials q WHERE q.org_id=p.org_id AND p.weekly_series_id IS NOT NULL AND q.weekly_series_id=p.weekly_series_id AND q.id<>p.id
      UNION SELECT q.title FROM ecology_series_issues a JOIN ecology_series_issues b ON b.event_id=a.event_id
        JOIN materials q ON q.id=b.material_id AND q.org_id=p.org_id WHERE a.material_id=p.id AND q.id<>p.id
    ) related ORDER BY title LIMIT 30) AS related,
    ARRAY(SELECT DISTINCT coalesce(a.name,files.id) FROM (
      SELECT value AS id FROM jsonb_array_elements_text(coalesce(p.content->'intakeAssetIds','[]')) UNION SELECT p.content->>'imageAssetId'
      UNION SELECT p.content->>'intakeAssetId' UNION SELECT f.value->>'id' FROM jsonb_each(coalesce(p.content->'channelFiles','{}')) group_files
        CROSS JOIN jsonb_array_elements(group_files.value) f WHERE p.content->'platforms' ? group_files.key
    ) files LEFT JOIN assets a ON a.id::text=files.id AND a.org_id=p.org_id WHERE files.id IS NOT NULL AND a.state IS DISTINCT FROM 'clean') AS missing,
    ARRAY(SELECT k FROM jsonb_array_elements_text(coalesce(p.content->'platforms','[]')) c(k) WHERE
      (p.content->>'format' ~* '(фото|видео|карусель|инфографик|карточк|репортаж|аудио)' OR p.content->'requiredMedia' ? k)
      AND nullif(p.content->>'imageAssetId','') IS NULL AND jsonb_array_length(coalesce(p.content->'channelFiles'->k,'[]'))=0) AS empty
    FROM materials p JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}`)
  return Object.fromEntries(rows.map(({id,...context})=>[id,context]))
 })
}
