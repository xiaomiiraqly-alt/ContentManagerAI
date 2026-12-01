import {sql} from 'drizzle-orm'
export async function editorialPerformance(tx,q,actor){
  const scope=sql`SELECT m.* FROM materials m JOIN memberships member ON member.org_id=m.org_id AND member.user_id=${actor.id}
    WHERE (${q.organization}='all' OR m.org_id=${q.organization}) AND (${q.rubric}='' OR btrim(m.content->>'tag')=${q.rubric})
    AND (${q.format}='' OR btrim(m.content->>'format')=${q.format}) AND EXISTS(SELECT 1 FROM channels c WHERE c.org_id=m.org_id
      AND (${q.channel}='' OR c.id=${q.channel}) AND (${q.platform}='all' OR c.platform=${q.platform})
      AND coalesce(m.content->'platforms',jsonb_build_array(m.content->>'platform')) ? c.platform)`
  const phase=(await tx.execute(sql`WITH visible AS (${scope}), e AS (
    SELECT phase,occurred_at,lag(phase) OVER w AS prior,lag(occurred_at) OVER w AS started FROM material_phase_events e
    JOIN visible v ON v.id=e.material_id WINDOW w AS(PARTITION BY material_id ORDER BY occurred_at,transition_id))
    SELECT prior,count(*)::int AS samples,round(avg(extract(epoch FROM occurred_at-started)/60)::numeric,1) AS minutes FROM e
    WHERE (occurred_at AT TIME ZONE 'Europe/Moscow')::date BETWEEN ${q.start} AND ${q.end}
    AND ((prior='draft' AND phase='review') OR (prior='review' AND phase='ready')) GROUP BY prior`)).rows
  const work=(await tx.execute(sql`WITH visible AS (${scope}), activity AS (
    SELECT a.approved_by AS actor, 'approved' AS kind FROM visible v JOIN material_approvals a ON a.material_id=v.id
      WHERE (a.approved_at AT TIME ZONE 'Europe/Moscow')::date BETWEEN ${q.start} AND ${q.end}
    UNION ALL SELECT r.reviewer,'returned' FROM visible v JOIN review_returns r ON r.material_id=v.id
      WHERE (r.occurred AT TIME ZONE 'Europe/Moscow')::date BETWEEN ${q.start} AND ${q.end}
    UNION ALL SELECT t.assignee,'production' FROM visible v JOIN production_tasks t ON t.material_id=v.id AND t.org_id=v.org_id WHERE t.state<>'done' AND t.due_on BETWEEN ${q.start} AND ${q.end}
    UNION ALL SELECT t.assignee,'assigned' FROM visible v JOIN revision_tasks t ON t.material_id=v.id WHERE NOT t.closed AND t.due_on BETWEEN ${q.start} AND ${q.end})
    SELECT u.login, count(*) FILTER(WHERE kind='production')::int AS production,count(*) FILTER(WHERE kind='assigned')::int AS assigned,count(*) FILTER(WHERE kind='returned')::int AS returned,
    count(*) FILTER(WHERE kind='approved')::int AS approved FROM activity JOIN users u ON u.id=actor GROUP BY u.id ORDER BY u.login`)).rows
  return [...['draft','review'].map(p=>{const r=phase.find(row=>row.prior===p);return [p==='draft'?'Средняя подготовка до передачи, минуты':'Среднее согласование до решения, минуты',r?r.minutes+' (измерено: '+r.samples+')':'Нет пар дат перехода']}),
    ...work.map(r=>['Сотрудник · '+r.login,'Активные поручения со сроком в периоде: '+r.production+'; открытые доработки: '+r.assigned+'; возвраты: '+r.returned+'; согласования: '+r.approved])]
}

export function topicReport(rows){
  const topics=new Map(),seen=new Set()
  for(const r of rows){
    if(seen.has(r.id))continue
    seen.add(r.id)
    const title=(r.event_title||r.title||'').trim()
    const topic=title.toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
    if(!topic)continue
    const record=topics.get(topic)??{title,total:0};record.total++;topics.set(topic,record)
  }
  return [['Различные темы (по названию события или материала)',topics.size],...Array.from(topics.values()).filter(r=>r.total>1).sort((a,b)=>b.total-a.total||a.title.localeCompare(b.title,'ru')).map(r=>['Повтор темы · '+r.title,r.total+' материалов'])]
}
