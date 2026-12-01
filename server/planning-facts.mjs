import {sql} from 'drizzle-orm'

// p is the material in both the calendar and recurring bank queries.
export const linkedPlanningFacts=sql`LEFT JOIN LATERAL (
  SELECT bool_or(f.state='confirmed') AS confirmed,bool_or(f.state<>'confirmed') AS unresolved,
    least(min(e.valid_until),min(f.valid_until))::text AS expires,
    min(e.event_date)::text AS event_day
  FROM production_event_materials m JOIN production_events e ON e.id=m.event_id AND e.org_id=p.org_id
  LEFT JOIN production_fact_materials l ON l.event_id=e.id AND l.material_id=p.id
  LEFT JOIN production_event_facts f ON f.event_id=e.id AND f.id=l.fact_id
  WHERE m.material_id=p.id
) linked ON true`

export function hasVerifiedFacts(row){
  const facts=row.content.facts ?? [],sources=row.content.sources ?? []
  return !row.unresolved && Boolean(row.confirmed || facts.length) &&
    facts.every(f=>f.verified && sources.some(s=>s.id===f.sourceId))
}
