import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {readPublicHttps} from './read-public-feed.mjs'
import {extractSourcePage} from './source-pages.mjs'

const eligible=sql`r.enabled AND r.action='feed-drafts' AND s.enabled AND c.decision='pending'
  AND automation_allowed('planning',r.org_id) AND automation_allowed('monitoring',r.org_id,s.channel_id)
  AND EXISTS(SELECT 1 FROM process_worker_control WHERE singleton AND NOT paused)
  AND EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id AND NOT u.disabled WHERE m.org_id=r.org_id AND m.user_id=r.owner_id AND m.role='admin')`

export async function researchFeedCandidate(db,read=readPublicHttps){
  const lease=randomUUID()
  const row=(await db.execute(sql`WITH candidate AS (
    SELECT c.id FROM feed_candidates c JOIN feed_sources s ON s.org_id=c.org_id AND s.url=c.feed_url
    JOIN autonomous_plan_rules r ON r.org_id=c.org_id WHERE ${eligible} AND c.article_url LIKE 'https://%'
    AND c.published_at IS NOT NULL AND c.research_after<=now() AND c.research_sources='[]'::jsonb
    ORDER BY c.research_after,c.discovered_at,c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED)
    UPDATE feed_candidates c SET research_lease=${lease},research_after=now()+interval '10 minutes'
    FROM candidate v WHERE v.id=c.id RETURNING c.id,c.org_id,c.article_url,c.published_at`)).rows[0]
  if(!row)return false
  let page
  try{page=extractSourcePage(await read(row.article_url,{accept:'text/html,text/plain',maxBytes:1024*1024}))}catch{/* Retry transient or unsupported responses later. */}
  await db.execute(sql`UPDATE feed_candidates c SET research_lease=NULL,research_after=now()+interval '1 day',
    research_detail=${page?.text?'Извлечена выдержка из первоисточника':'Не удалось прочитать первоисточник'},
    research_sources=CASE WHEN ${Boolean(page?.text)} THEN jsonb_build_array(jsonb_build_object('id',${randomUUID()}::text,
      'url',c.article_url,'date',to_char(c.published_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD'),'excerpt',${page?.text.slice(0,3500)||''}::text))
      ELSE c.research_sources END,research_revision=c.research_revision+1
    FROM feed_sources s,autonomous_plan_rules r WHERE c.id=${row.id} AND c.research_lease=${lease} AND c.research_sources='[]'::jsonb
    AND r.org_id=c.org_id AND s.org_id=c.org_id AND s.url=c.feed_url AND ${eligible}`)
  return true
}

export async function planFeedDrafts(tx,org,owner,date,needed){
  const platform=(await tx.execute(sql`SELECT c.platform FROM channels c WHERE c.org_id=${org} AND automation_allowed('planning',c.org_id,c.id)
    AND NOT EXISTS(SELECT 1 FROM planning_reserves p WHERE p.org_id=c.org_id AND p.day=${date}::date AND p.platform=c.platform)
    AND NOT EXISTS(SELECT 1 FROM materials m WHERE m.org_id=c.org_id AND m.planned_on=${date}::date
      AND (m.content->>'planningLocked'='true' OR m.content->>'status' IN ('ready','published')) AND m.content->'platforms' ? c.platform)
    ORDER BY c.platform LIMIT 1`)).rows[0]?.platform
  if(!platform)return []
  const rows=(await tx.execute(sql`SELECT c.* FROM feed_candidates c JOIN feed_sources s ON s.org_id=c.org_id AND s.url=c.feed_url
    JOIN autonomous_plan_rules r ON r.org_id=c.org_id WHERE c.org_id=${org} AND ${eligible} AND jsonb_array_length(c.research_sources)>0
    ORDER BY c.discovered_at DESC,c.id LIMIT ${needed} FOR UPDATE OF c SKIP LOCKED`)).rows
  const materials=[]
  for(const candidate of rows){
    const material=randomUUID(),idea=randomUUID(),task=randomUUID(),sources=candidate.research_sources
    const excerpt=sources[0].excerpt.trim()
    if(!excerpt)continue
    const content={organization:org,title:candidate.title,body:excerpt,status:'draft',platforms:[platform],date,time:'',
      editorialBrief:'Сверить утверждения и даты с сохранёнными первоисточниками',sources}
    await tx.execute(sql`INSERT INTO editorial_ideas(id,org_id,title,description,platforms,origin,stage)
      VALUES(${idea},${org},${candidate.title},${excerpt},ARRAY[${platform}]::text[],${candidate.article_url},'research')`)
    await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content,planned_on)
      VALUES(${material},${org},${candidate.title},${excerpt},${JSON.stringify(content)}::jsonb,${date}::date)`)
    await tx.execute(sql`INSERT INTO idea_publications(idea_id,material_id) VALUES(${idea},${material})`)
    await tx.execute(sql`UPDATE feed_candidates SET decision='accepted',material_id=${material},reviewed_by=NULL,reviewed_at=NULL,
      research_detail='Черновик подготовлен по правилу. Требуется проверка редактора.' WHERE id=${candidate.id}`)
    await tx.execute(sql`INSERT INTO production_tasks(id,org_id,material_id,title,assignee,due_on,state,created_by)
      VALUES(${task},${org},${material},${'Проверить источники и черновик · '+candidate.title},${owner},${date}::date,'open',${owner})`)
    materials.push(material)
  }
  return materials
}
