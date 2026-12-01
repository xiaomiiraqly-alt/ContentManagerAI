import {z} from 'zod'
import {sql} from 'drizzle-orm'
const short=z.string().trim().max(500)
export const suggested=z.object({date:z.union([z.literal(''),z.iso.date()]).default(''),place:short.default(''),participants:short.default(''),
  result:short.default(''),rubric:z.string().max(120).default(''),organization:z.string().max(120).default(''),channels:z.array(z.string().max(64)).max(32).default([]),
  versions:z.array(z.string().trim().min(1).max(180)).max(8).default([])})
export async function intakeChoices(db,org,actor){
 const channels=(await db.execute(sql`SELECT DISTINCT platform FROM channels WHERE org_id=${org} ORDER BY platform`)).rows.map(c=>c.platform)
 const rubrics=(await db.execute(sql`SELECT name FROM editorial_rubrics WHERE org_id=${org} ORDER BY name`)).rows.map(c=>c.name)
 const organizations=(await db.execute(sql`SELECT o.id,o.name FROM organizations o JOIN memberships m ON m.org_id=o.id WHERE m.user_id=${actor.id} ORDER BY o.id`)).rows
 return {channels,rubrics,organizations}
}
export function normalizeSuggestions(input,options,parts){
 const s=suggested.parse(input)
 return {...s,place:parts.some(t=>t.includes(s.place))?s.place:'',participants:parts.some(t=>t.includes(s.participants))?s.participants:'',
  result:parts.some(t=>t.includes(s.result))?s.result:'',organization:options.organizations.some(o=>o.id===s.organization)?s.organization:'',
  rubric:options.rubrics.includes(s.rubric)?s.rubric:'',channels:[...new Set(s.channels.filter(p=>options.channels.includes(p)))]}
}
