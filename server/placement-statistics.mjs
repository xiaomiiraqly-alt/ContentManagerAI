import {editorialGroups,exportPlacements,reactionLeaders,coveredEvents,editorialFindings} from './placement-export.mjs'
import {registerTelegramObservation} from './channel-observations.mjs'
import {editorialPerformance,topicReport} from './editorial-performance.mjs'
import {registerReportTemplates,readTemplate,templateNames} from './report-templates.mjs'
import {engagementSummary} from './report-engagement.mjs'
import {parseStatisticsCsv} from './statistics-csv.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {platforms} from '../src/calendar.js'
import {placementCounters} from '../src/placement-counters.js'

const counter=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable()
const input=z.object({
  revision:z.number().int().positive(),channel:z.string().min(1),source:z.string().trim().min(1).max(200),
  observedAt:z.iso.datetime(),
  metrics:z.strictObject(Object.fromEntries(Object.keys(placementCounters).map(key=>[key,counter])))
})

function reportContentFilter(q,content){
  return sql`AND (${q.rubric}='' OR btrim(${content}->>'tag')=${q.rubric})
    AND (${q.format}='' OR btrim(${content}->>'format')=${q.format})`
}

export function registerPlacementStatistics(app,db,user,fail){
  registerTelegramObservation(app,db,fail)
  registerReportTemplates(app,db,user,fail)
  const base='/api/posts/:id/statistics'
  function visible(id,actor){
    return sql`FROM confirmed_channel_placements p JOIN channels c ON c.id=p.channel_id
      JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id
      JOIN memberships member ON member.org_id=m.org_id AND member.user_id=${actor.id}
      WHERE p.material_id=${id}`
  }
  app.post('/api/analytics/audience',async req=>{
    const actor=await user(req)
    const data=z.object({channel:z.string().min(1),date:z.iso.date(),subscribers:z.number().int().min(0).max(2147483647),source:z.string().trim().min(1).max(200)}).parse(req.body)
    return db.transaction(async tx=>{
      const permission=(await tx.execute(sql`SELECT member.role,(${data.date}::date <= (now() AT TIME ZONE 'Europe/Moscow')::date) AS valid
        FROM channels c JOIN memberships member ON member.org_id=c.org_id WHERE c.id=${data.channel} AND member.user_id=${actor.id} FOR SHARE OF member`)).rows[0]
      if(!['admin','editor','approver'].includes(permission?.role))fail(403,'Недостаточно прав для записи наблюдения')
      if(!permission.valid)fail(422,'Дата наблюдения ещё не наступила')
      const saved=await tx.execute(sql`INSERT INTO channel_audience(channel_id,observed_on,subscribers,source,recorded_by)
        VALUES(${data.channel},${data.date}::date,${data.subscribers},${data.source},${actor.id}) ON CONFLICT DO NOTHING RETURNING channel_id`)
      if(!saved.rowCount){
        const same=await tx.execute(sql`SELECT 1 FROM channel_audience WHERE channel_id=${data.channel} AND observed_on=${data.date}::date
          AND subscribers=${data.subscribers} AND source=${data.source}`)
        if(!same.rowCount)fail(409,'За этот день уже записано другое наблюдение')
      }
      return {added:Boolean(saved.rowCount)}
    })
  })
  app.get('/api/analytics/statistics',async (req,reply)=>{
    const actor=await user(req)
    const q=z.object({start:z.iso.date(),end:z.iso.date(),organization:z.string(),platform:z.string().default('all'),
      channel:z.string().max(240).default(''),rubric:z.string().trim().max(160).default(''),format:z.string().trim().max(160).default(''),
      template:z.enum(Object.keys(templateNames)).optional(),templateVersion:z.coerce.number().int().nonnegative().optional(),
      view:z.enum(['filters','rows','response','groups','summary-csv','csv','xlsx','docx','pdf']).default('rows'),age:z.enum(['latest','day','week']).default('latest'),page:z.coerce.number().int().min(0).max(10000000).default(0)}).parse(req.query)
    if(q.start>q.end)fail(422,'Проверьте границы периода')
    if(q.template && q.organization==='all')fail(422,'Выберите учреждение для выгрузки по шаблону.')
    const channelFilter=sql`AND (${q.channel}='' OR c.id=${q.channel})`
    if(q.view==='filters'){
      return db.transaction(async tx=>{
        const channels=(await tx.execute(sql`SELECT c.id,c.platform,c.org_id,o.name AS organization FROM channels c
          JOIN organizations o ON o.id=c.org_id JOIN memberships member ON member.org_id=c.org_id
          WHERE member.user_id=${actor.id} AND (${q.organization}='all' OR c.org_id=${q.organization})
            AND (${q.platform}='all' OR c.platform=${q.platform}) ORDER BY o.name,c.platform,c.id`)).rows
        const labels=(await tx.execute(sql`WITH visible AS (
          SELECT m.id,m.content FROM materials m JOIN memberships member ON member.org_id=m.org_id
          WHERE member.user_id=${actor.id} AND (${q.organization}='all' OR m.org_id=${q.organization})
        ), editions AS (
          SELECT content FROM visible UNION ALL
          SELECT a.snapshot FROM material_approvals a JOIN visible m ON m.id=a.material_id
        ) SELECT array_agg(DISTINCT rubric ORDER BY rubric) FILTER (WHERE rubric<>'') AS rubrics,
          array_agg(DISTINCT format ORDER BY format) FILTER (WHERE format<>'') AS formats
          FROM (SELECT btrim(content->>'tag') AS rubric,btrim(content->>'format') AS format FROM editions
            WHERE ${q.platform}='all' OR coalesce(content->'platforms',jsonb_build_array(content->>'platform')) ? ${q.platform}) labels`)).rows[0]
        return {channels,rubrics:labels.rubrics??[],formats:labels.formats??[]}
      },{isolationLevel:'repeatable read',accessMode:'read only'})
    }
    const ageFilter={latest:sql``,day:sql`AND s.observed_at>=p.confirmed_at+interval '24 hours' AND s.observed_at<p.confirmed_at+interval '48 hours'`,
      week:sql`AND s.observed_at>=p.confirmed_at+interval '144 hours' AND s.observed_at<p.confirmed_at+interval '168 hours'`}[q.age]
    const end=sql`((${q.end}::date+1)::timestamp AT TIME ZONE 'Europe/Moscow')`
    const placements=sql`SELECT p.material_id AS id,p.channel_id,p.revision,p.confirmed_at,c.platform,c.org_id,o.name AS organization_name,
      a.snapshot->>'title' AS title,a.snapshot->>'tag' AS rubric,a.snapshot->>'format' AS format,e.id AS event_id,e.title AS event_title,
      coalesce(e.event_date::text,nullif(a.snapshot->>'eventDate','')) AS event_date,last_sample.source,last_sample.observed_at,last_sample.metrics
      FROM confirmed_channel_placements p JOIN channels c ON c.id=p.channel_id JOIN organizations o ON o.id=c.org_id
      JOIN materials m ON m.id=p.material_id AND m.org_id=c.org_id
      JOIN memberships member ON member.org_id=m.org_id AND member.user_id=${actor.id}
      LEFT JOIN editorial_events e ON e.id=m.event_id
      JOIN material_approvals a ON a.material_id=p.material_id AND a.revision=p.revision
      LEFT JOIN LATERAL (SELECT s.source,s.observed_at,s.metrics FROM placement_statistics s
        WHERE (s.material_id,s.revision,s.channel_id)=(p.material_id,p.revision,p.channel_id)
        AND s.observed_at>=p.confirmed_at AND s.observed_at<${end} ${ageFilter}
        ORDER BY s.observed_at DESC,s.recorded_at DESC,s.source LIMIT 1) last_sample ON true
      WHERE p.confirmed_at>=(${q.start}::date::timestamp AT TIME ZONE 'Europe/Moscow') AND p.confirmed_at<${end}
        AND (${q.organization}='all' OR c.org_id=${q.organization}) AND (${q.platform}='all' OR c.platform=${q.platform}) ${channelFilter} ${reportContentFilter(q,sql`a.snapshot`)}`
    if(q.view==='response'){
      if(q.platform==='all')fail(422,'Выберите одну площадку для сравнения отклика')
      const cells=(await db.execute(sql`WITH placements AS (${placements})
        SELECT extract(isodow FROM confirmed_at AT TIME ZONE 'Europe/Moscow')::int-1 AS day,
          extract(hour FROM confirmed_at AT TIME ZONE 'Europe/Moscow')::int AS hour,
          count(*)::int AS placements,count(metrics->>'reactions')::int AS measured,
          count(DISTINCT id) FILTER(WHERE metrics->>'reactions' IS NOT NULL)::int AS materials,
          avg((metrics->>'reactions')::numeric)::float8 AS average
        FROM placements GROUP BY day,hour ORDER BY day,hour`)).rows
      return {cells}
    }
    const ordered=sql`${placements} ORDER BY p.confirmed_at DESC,p.material_id,p.revision,p.channel_id`
    if(['groups','summary-csv','xlsx','docx','pdf'].includes(q.view)){
      const report=await db.transaction(async tx=>{
        const records=(await tx.execute(ordered)).rows
        const plan=(await tx.execute(sql`WITH visible AS (
          SELECT m.* FROM materials m JOIN memberships member ON member.org_id=m.org_id
          WHERE member.user_id=${actor.id} AND (${q.organization}='all' OR m.org_id=${q.organization})
        ), targets AS (
          SELECT m.id,m.planned_on,c.id AS channel_id FROM visible m JOIN channels c ON c.org_id=m.org_id
          AND coalesce(m.content->'platforms',jsonb_build_array(m.content->>'platform')) ? c.platform
          WHERE m.planned_on BETWEEN ${q.start}::date AND ${q.end}::date AND (${q.platform}='all' OR c.platform=${q.platform})
          ${channelFilter} ${reportContentFilter(q,sql`m.content`)}
        )
        SELECT count(*)::int AS planned,count(*) FILTER(WHERE EXISTS(
          SELECT 1 FROM confirmed_channel_placements p JOIN material_approvals a
          ON a.material_id=p.material_id AND a.revision=p.revision
          WHERE p.material_id=t.id AND p.channel_id=t.channel_id AND p.confirmed_at<${end}
            AND a.snapshot->>'date'=t.planned_on::text
        ))::int AS fulfilled,(SELECT count(DISTINCT a.material_id)::int FROM material_approvals a
          JOIN visible m ON m.id=a.material_id WHERE a.approved_at>=(${q.start}::date::timestamp AT TIME ZONE 'Europe/Moscow')
          AND a.approved_at<${end} AND (${q.platform}='all' OR coalesce(a.snapshot->'platforms',jsonb_build_array(a.snapshot->>'platform')) ? ${q.platform})
          ${reportContentFilter(q,sql`a.snapshot`)}
          AND (${q.channel}='' OR EXISTS(SELECT 1 FROM channels c WHERE c.id=${q.channel} AND c.org_id=m.org_id
            AND coalesce(a.snapshot->'platforms',jsonb_build_array(a.snapshot->>'platform')) ? c.platform))
        ) AS prepared,now()>=${end} AS period_ended FROM targets t`)).rows[0]
        const audience=(await tx.execute(sql`SELECT c.id,c.org_id,o.name AS organization_name,c.platform,member.role IN ('editor','approver','admin') AS editable,
          (SELECT jsonb_agg(jsonb_build_object('day',observed_on,'value',subscribers,'source',source) ORDER BY observed_on) FROM channel_audience s
            WHERE s.channel_id=c.id AND s.observed_on BETWEEN ${q.start}::date AND ${q.end}::date) AS series,
          first_sample.day AS first_day,first_sample.subscribers AS first_count,first_sample.source AS first_source,
          last_sample.day AS last_day,last_sample.subscribers AS last_count,last_sample.source AS last_source
          FROM channels c JOIN organizations o ON o.id=c.org_id JOIN memberships member ON member.org_id=c.org_id AND member.user_id=${actor.id}
          LEFT JOIN LATERAL (SELECT observed_on::text AS day,subscribers,source FROM channel_audience WHERE channel_id=c.id AND observed_on BETWEEN ${q.start}::date AND ${q.end}::date ORDER BY observed_on LIMIT 1) first_sample ON true
          LEFT JOIN LATERAL (SELECT observed_on::text AS day,subscribers,source FROM channel_audience WHERE channel_id=c.id AND observed_on BETWEEN ${q.start}::date AND ${q.end}::date ORDER BY observed_on DESC LIMIT 1) last_sample ON true
          WHERE (${q.organization}='all' OR c.org_id=${q.organization}) AND (${q.platform}='all' OR c.platform=${q.platform}) ${channelFilter} ORDER BY c.org_id,c.platform`)).rows
        const organizationName=q.organization==='all'?null:audience[0]?.organization_name ??
          (await tx.execute(sql`SELECT o.name FROM organizations o JOIN memberships m ON m.org_id=o.id
            WHERE o.id=${q.organization} AND m.user_id=${actor.id}`)).rows[0]?.name
        const template=q.template && organizationName?await readTemplate(tx,q.organization,q.template,q.templateVersion):null
        if(q.template && !template)fail(404,'Версия шаблона недоступна.')
        return {records,plan,audience,organizationName,template,performance:await editorialPerformance(tx,q,actor)}
      },{isolationLevel:'repeatable read',accessMode:'read only'})
      const {records,plan,audience}=report
      const planSummary=[...report.performance,...topicReport(records),
        ['Подготовлено материалов (согласовано за период)',plan.prepared],
        ['По текущему календарю, размещений',plan.planned],
        ['Подтверждено к концу периода по этому плану',plan.fulfilled],
        ['Исполнение контент-плана',plan.planned?new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:1}).format(plan.fulfilled/plan.planned):'Нет запланированных размещений']
      ]
      const rubricEngagement=engagementSummary(records,'rubric')
      const engagement=engagementSummary(records)
      const findings=editorialFindings(records,plan,plan.period_ended)
      if(q.view!=='groups'){
        const include=key=>!report.template || report.template.sections.includes(key)
        const notes=findings.flatMap(([issue,action])=>[['Выявленная проблема',issue],['Рекомендация на следующий период',action]])
        if(!notes.length)notes.push(['Проблемы и рекомендации','По проверенным показателям замечаний нет.'])
        if(!include('findings'))notes.length=0
        for(const row of include('audience')?audience:[]){
          const label='Аудитория · '+row.organization_name+' · '+(platforms[row.platform]??row.platform)
          const observations=[]
          if(row.first_day)observations.push(row.first_day+' — '+row.first_count+' ('+row.first_source+')')
          if(row.first_day!==row.last_day){
            observations.push(row.last_day+' — '+row.last_count+' ('+row.last_source+')','Изменение: '+(row.last_count-row.first_count))
          }else observations.push(row.first_day?'Для сравнения нужен второй замер':'Нет наблюдений')
          notes.push([label,observations.join(' · ')])
        }
        return exportPlacements(reply,{...q,organizationName:report.organizationName,layout:report.template},records,[...(include('plan')?planSummary:[]),...(include('engagement')?[...engagement,...rubricEngagement.map(r=>({...r,format:'Рубрика · '+r.format}))]:[]).map(r=>[r.platform+' · '+r.format+' · взаимодействия на 100 просмотров',r.rate+' ('+r.measured+' из '+r.total+' размещений)']),...notes])
      }
      return {engagement,rubricEngagement,groups:editorialGroups(records),leaders:reactionLeaders(records,q.age),plan:planSummary,audience,findings,events:coveredEvents(records)}
    }
    if(q.view==='csv')return exportPlacements(reply,q,(await db.execute(ordered)).rows)
    const rows=(await db.execute(sql`${ordered} LIMIT 31 OFFSET ${q.page*30}`)).rows
    return {rows:rows.slice(0,30),hasMore:rows.length>30}
  })
  app.get(base,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    return (await db.execute(sql`SELECT p.revision,p.channel_id,c.platform,p.confirmed_at,
      member.role IN ('editor','approver','admin') AS editable,
      (SELECT jsonb_build_object('at',poll.checked_at,'available',poll.available) FROM placement_stat_polls poll
       WHERE (poll.material_id,poll.revision,poll.channel_id)=(p.material_id,p.revision,p.channel_id)) AS poll,
      coalesce((SELECT jsonb_agg(jsonb_build_object('observedAt',s.observed_at,'source',s.source,
        'metrics',s.metrics,'recordedAt',s.recorded_at,'author',u.login,'origin',s.origin) ORDER BY s.observed_at DESC,s.recorded_at DESC,s.source)
        FROM placement_statistics s LEFT JOIN users u ON u.id=s.recorded_by
        WHERE (s.material_id,s.revision,s.channel_id)=(p.material_id,p.revision,p.channel_id)),'[]') AS history
      ${visible(id,actor)} ORDER BY p.revision DESC,c.platform`)).rows
  })
  async function writeBatch(id,actor,channel,revision,observations){
    return db.transaction(async tx=>{
      const target=await tx.execute(sql`SELECT p.confirmed_at ${visible(id,actor)} AND p.revision=${revision}
        AND p.channel_id=${channel} AND member.role IN ('editor','approver','admin') FOR SHARE OF member,c FOR UPDATE OF m`)
      if(!target.rowCount)fail(403,'Подтверждённое размещение недоступно')
      let inserted=0
      for(const data of observations){
        const prefix=data.line?'Строка '+data.line+'. ':''
        if(Date.parse(data.observedAt)>Date.now())fail(422,prefix+'Время наблюдения ещё не наступило')
        const metrics=JSON.stringify(data.metrics)
        const saved=await tx.execute(sql`INSERT INTO placement_statistics(material_id,revision,channel_id,observed_at,source,metrics,recorded_by)
          VALUES(${id},${revision},${channel},${data.observedAt},${data.source},${metrics}::jsonb,${actor.id})
          ON CONFLICT DO NOTHING RETURNING recorded_at`)
        if(!saved.rowCount){
          const same=await tx.execute(sql`SELECT 1 FROM placement_statistics WHERE material_id=${id} AND revision=${revision}
            AND channel_id=${channel} AND observed_at=${data.observedAt} AND source=${data.source} AND origin='manual' AND metrics=${metrics}::jsonb`)
          if(!same.rowCount)fail(409,prefix+'Для этого источника и времени уже записаны другие значения')
        }
        inserted+=saved.rowCount
      }
      return {inserted,duplicates:observations.length-inserted}
    })
  }
  app.post(base,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),data=input.parse(req.body)
    await writeBatch(id,actor,data.channel,data.revision,[data])
    return {ok:true}
  })
  app.post(base+'/import',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const data=input.pick({channel:true,revision:true}).extend({csv:z.string().min(1).max(524288)}).parse(req.body)
    if(Buffer.byteLength(data.csv,'utf8')>524288)fail(422,'Файл превышает 512 КиБ')
    return writeBatch(id,actor,data.channel,data.revision,parseStatisticsCsv(data.csv,fail))
  })
}
