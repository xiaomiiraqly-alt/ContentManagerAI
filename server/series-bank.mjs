import {hasVerifiedFacts,linkedPlanningFacts} from './planning-facts.mjs'
import {sql} from 'drizzle-orm'

export async function bankCandidates(connection,org) {
  const result=await connection.execute(sql`SELECT p.id,p.title,p.revision,p.content,linked.* FROM materials p ${linkedPlanningFacts} WHERE p.org_id=${org} AND
    p.planned_on IS NULL AND p.weekly_series_id IS NULL AND p.content->>'status'='draft'
    AND p.content->>'planningLocked' IS DISTINCT FROM 'true' AND coalesce(trim(p.content->>'sourceConflict'),'')=''
    AND NOT EXISTS(SELECT 1 FROM (
      SELECT unnest(ARRAY[p.content->>'intakeAssetId',p.content->>'imageAssetId']) AS id
      UNION ALL SELECT value FROM jsonb_array_elements_text(coalesce(p.content->'intakeAssetIds','[]'::jsonb))
    ) ref
      WHERE ref.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM assets a WHERE a.org_id=p.org_id AND a.id::text=ref.id AND a.state='clean'))
    AND NOT EXISTS(SELECT 1 FROM jsonb_each(coalesce(p.content->'channelFiles','{}')) group_files(platform,items)
      CROSS JOIN jsonb_array_elements(group_files.items) file
      WHERE p.content->'platforms' ? group_files.platform AND NOT EXISTS(
        SELECT 1 FROM assets a WHERE a.org_id=p.org_id AND a.id::text=file->>'id' AND a.state='clean'))
    ORDER BY p.id`)
  return result.rows.filter(hasVerifiedFacts)
}
export function fitsSeries(candidate,rule,date) {
  const p=candidate.content,channels=p.platforms ?? [p.platform || 'telegram']
  return (!candidate.expires || candidate.expires>=date) && p.tag===rule.tag && (!(p.eventDate || candidate.event_day) || (p.eventDate || candidate.event_day)===date) &&
    channels.length===rule.platforms.length && rule.platforms.every(c=>channels.includes(c))
}
