import {registerChannelAccessCheck} from './channel-access-check.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const sections=['today','week','working','review','overdue','noMedia','events','ideas','ecology','channels','errors','plan']
const query=z.object({organization:z.string().min(1).max(120).default('all'),section:z.enum(sections).default('today'),
  page:z.coerce.number().int().min(0).max(1000000).default(0)})
const pageSize=30

export function registerOperationsOverview(app,db,user,fail){
  registerChannelAccessCheck(app,db,user,fail)
  app.get('/api/operations/overview',async req=>{
    const actor=await user(req),q=query.parse(req.query)
    const result=(await db.execute(sql`
      WITH bounds AS (
        SELECT (now() AT TIME ZONE 'Europe/Moscow')::date AS today,now() AS observed
      ), orgs AS (
        SELECT org_id FROM memberships WHERE user_id=${actor.id} AND (${q.organization}='all' OR org_id=${q.organization})
      ), cards AS (
        SELECT m.id,m.org_id,m.title,m.event_id,m.planned_on,m.revision,coalesce(m.content->>'status','draft') AS status,m.content->>'time' AS time,
          coalesce(m.content->'platforms',jsonb_build_array(m.content->>'platform')) AS platforms,
          nullif(m.content->>'imageAssetId','') IS NOT NULL OR nullif(m.content->>'image','') IS NOT NULL OR EXISTS(
            SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(m.content->'channelFiles')='object' THEN m.content->'channelFiles' ELSE '{}'::jsonb END) f(platform,files)
            WHERE coalesce(m.content->'platforms',jsonb_build_array(m.content->>'platform')) ? f.platform
              AND jsonb_typeof(f.files)='array' AND f.files<>'[]'::jsonb
          ) AS has_media
        FROM materials m JOIN orgs o ON o.org_id=m.org_id
      ), channels_in_scope AS (
        SELECT c.* FROM channels c JOIN orgs o USING(org_id)
      ), week_cards AS (
        SELECT m.* FROM cards m CROSS JOIN bounds b WHERE m.planned_on BETWEEN b.today AND b.today+6
      ), week_plan AS (
        SELECT m.id,m.org_id,m.title,m.planned_on,c.id AS channel_id,c.platform,EXISTS(
          SELECT 1 FROM confirmed_channel_placements p JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
          WHERE p.material_id=m.id AND p.channel_id=c.id AND p.confirmed_at<=b.observed AND a.snapshot->>'date'=m.planned_on::text
        ) AS fulfilled
        FROM week_cards m JOIN channels_in_scope c ON c.org_id=m.org_id AND m.platforms ? c.platform CROSS JOIN bounds b
      ), recent_events AS (
        SELECT DISTINCT ON (e.id) e.id,e.title,e.created_at,e.event_date,m.org_id,m.id AS material_id,
          count(*) OVER(PARTITION BY e.id) AS linked_count
        FROM editorial_events e JOIN cards m ON m.event_id=e.id CROSS JOIN bounds b
        WHERE e.created_at>=((b.today-6)::timestamp AT TIME ZONE 'Europe/Moscow') AND e.created_at<=b.observed
        ORDER BY e.id,m.org_id,m.id
      ), latest_delivery AS (
        SELECT DISTINCT ON (d.material_id,d.revision,d.channel_id) d.id,d.material_id,d.revision,d.channel_id,d.state,
          coalesce(d.started_at,d.requested_at) AS occurred,c.org_id,c.platform,m.title
        FROM channel_deliveries d JOIN channels_in_scope c ON c.id=d.channel_id JOIN cards m ON m.id=d.material_id AND m.org_id=c.org_id
        ORDER BY d.material_id,d.revision,d.channel_id,d.requested_at DESC,d.id DESC
      ), records(section,id,title,org,detail,material_id,kind,sort_day) AS (
        SELECT which.section,m.id::text,m.title,m.org_id,concat_ws(' · ',m.planned_on::text,nullif(m.time,'')),m.id,'material',m.planned_on
          FROM week_cards m CROSS JOIN bounds b CROSS JOIN (VALUES('today'),('week')) which(section)
          WHERE which.section='week' OR m.planned_on=b.today
        UNION ALL SELECT list.section,m.id::text,m.title,m.org_id,list.detail,m.id,'material',m.planned_on
          FROM cards m CROSS JOIN LATERAL (VALUES
            ('working',m.status='draft','Черновик'),('review',m.status='review','На согласовании · версия '||m.revision),('noMedia',NOT m.has_media,'Без медиа для публикации')
          ) list(section,included,detail) WHERE list.included
        UNION ALL SELECT 'overdue',m.id::text,m.title,m.org_id,'Срок '||t.due_on::text||' · '||t.reason,m.id,'task',t.due_on
          FROM revision_tasks t JOIN cards m ON m.id=t.material_id CROSS JOIN bounds b WHERE NOT t.closed AND t.due_on<b.today
        UNION ALL SELECT 'events',e.id::text,e.title,e.org_id,'Зарегистрирован '||to_char(e.created_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD')
          ||' · связанных материалов: '||e.linked_count,e.material_id,'event',(e.created_at AT TIME ZONE 'Europe/Moscow')::date FROM recent_events e
        UNION ALL SELECT 'events',e.id::text,e.title,e.org_id,'Зарегистрирован '||to_char(e.created_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD')
          ||' · фактов: '||(SELECT count(*) FROM production_event_facts f WHERE f.event_id=e.id),
          NULL::uuid,'production-event',(e.created_at AT TIME ZONE 'Europe/Moscow')::date
          FROM production_events e JOIN orgs o USING(org_id) CROSS JOIN bounds b
          WHERE e.created_at>=((b.today-6)::timestamp AT TIME ZONE 'Europe/Moscow') AND e.created_at<=b.observed
        UNION ALL SELECT 'ideas',f.id::text,f.title,f.org_id,'Обнаружено '||to_char(f.discovered_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD')
          ||' · ожидает проверки',NULL::uuid,'idea',(f.discovered_at AT TIME ZONE 'Europe/Moscow')::date
          FROM feed_candidates f JOIN orgs o USING(org_id) CROSS JOIN bounds b WHERE f.decision='pending'
            AND f.discovered_at>=((b.today-6)::timestamp AT TIME ZONE 'Europe/Moscow') AND f.discovered_at<=b.observed
        UNION ALL SELECT 'ecology',e.id::text,e.title,e.org_id,e.event_date::text||' · начало подготовки '||(e.event_date-e.lead_days)::text,
          m.id,'ecology',e.event_date FROM ecology_dates e JOIN orgs o USING(org_id) LEFT JOIN cards m ON m.id=e.material_id AND m.org_id=e.org_id
          CROSS JOIN bounds b WHERE e.event_date BETWEEN b.today AND b.today+29
        UNION ALL SELECT 'channels',c.id,c.platform,c.org_id,CASE
          WHEN nullif(btrim(c.url),'') IS NOT NULL AND nullif(btrim(c.external_id),'') IS NOT NULL THEN 'Указаны адрес и внешний идентификатор'
          WHEN nullif(btrim(c.url),'') IS NOT NULL THEN 'Указан только адрес'
          WHEN nullif(btrim(c.external_id),'') IS NOT NULL THEN 'Указан только внешний идентификатор'
          ELSE 'Реквизиты не заполнены' END||CASE WHEN EXISTS(SELECT 1 FROM delivery_worker_presence w CROSS JOIN LATERAL jsonb_array_elements(w.connections) j
            WHERE w.seen_at>now()-interval '2 minutes' AND j->>'channel'=c.id AND j->>'target'=c.external_id)
          THEN ' · обработчик доставки подключён' ELSE ' · обработчик доставки не обнаружен' END||
          coalesce((SELECT ' · опрос статистики '||to_char(p.checked_at AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY HH24:MI')||
            CASE WHEN p.available THEN ' МСК: данные получены' ELSE ' МСК: данные недоступны' END
            FROM placement_stat_polls p WHERE p.channel_id=c.id ORDER BY p.checked_at DESC LIMIT 1),' · статистика не опрашивалась')||
          coalesce((SELECT ' · '||to_char(h.checked_at AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY HH24:MI')||' МСК · '||h.detail FROM channel_access_checks h
            WHERE h.channel_id=c.id AND h.target=coalesce(c.external_id,'')),' · проверка токена и прав не запускалась'),NULL::uuid,'channel',NULL::date FROM channels_in_scope c
        UNION ALL SELECT 'errors',d.id::text,d.title,d.org_id,d.platform||' · версия '||d.revision||' · '||
          CASE WHEN d.state='failed' THEN 'Ошибка отправки' ELSE 'Отправка не подтверждена — требуется сверка' END,
          d.material_id,'delivery',(d.occurred AT TIME ZONE 'Europe/Moscow')::date FROM latest_delivery d
          WHERE d.state IN ('failed','unknown') AND NOT EXISTS(SELECT 1 FROM confirmed_channel_placements p
            WHERE (p.material_id,p.revision,p.channel_id)=(d.material_id,d.revision,d.channel_id))
        UNION ALL SELECT 'plan',p.id::text||'/'||p.channel_id,p.title,p.org_id,p.planned_on::text||' · '||p.platform||' · '||
          CASE WHEN p.fulfilled THEN 'Размещение подтверждено' ELSE 'Ожидает подтверждения' END,p.id,'placement',p.planned_on FROM week_plan p
      )
      SELECT b.today::text,EXISTS(SELECT 1 FROM orgs) AS permitted,
        (SELECT jsonb_object_agg(section,n) FROM (SELECT section,count(*)::int AS n FROM records GROUP BY section) counts) AS counts,
        ARRAY(SELECT jsonb_strip_nulls(jsonb_build_object('id',r.id,'title',r.title,'org',r.org,'detail',r.detail,'materialId',r.material_id,'kind',r.kind,'eventId',CASE WHEN r.section='events' THEN r.id END,
          'canCheck',CASE WHEN r.kind='channel' THEN EXISTS(SELECT 1 FROM memberships m WHERE m.org_id=r.org AND m.user_id=${actor.id} AND m.role='admin' AND NOT m.delegated_admin) END,'legacyEvent',CASE WHEN r.section='events' THEN r.kind='event' END,'deliveryState',d.state,'attemptTime',to_char(d.occurred AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY HH24:MI')))
          FROM records r LEFT JOIN latest_delivery d ON r.kind='delivery' AND d.id::text=r.id WHERE r.section=${q.section} ORDER BY CASE WHEN r.section IN ('events','ideas','errors') THEN r.sort_day END DESC NULLS LAST,
          r.sort_day NULLS LAST,r.title,r.id LIMIT ${pageSize+1} OFFSET ${q.page*pageSize}) AS rows,
        ARRAY(SELECT jsonb_build_object('org',o.org_id,'planned',count(p.id)::int,'fulfilled',count(p.id) FILTER(WHERE p.fulfilled)::int)
          FROM orgs o LEFT JOIN week_plan p ON p.org_id=o.org_id GROUP BY o.org_id ORDER BY o.org_id) AS stats
      FROM bounds b
    `)).rows[0]
    if(q.organization!=='all' && !result.permitted)fail(403,'Учреждение недоступно')
    const counts=Object.fromEntries(sections.map(name=>[name,result.counts?.[name]??0]))
    return {today:result.today,counts,section:q.section,rows:result.rows.slice(0,pageSize),hasMore:result.rows.length>pageSize,organizationStats:result.stats}
  })
}
