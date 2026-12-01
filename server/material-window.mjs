import {sql} from 'drizzle-orm'
import {z} from 'zod'
const filters=z.strictObject({org:z.string().min(1).max(128).default('all'),
  scope:z.enum(['calendar','bank','search','all']).default('calendar'),from:z.iso.date().optional(),to:z.iso.date().optional(),
  q:z.string().trim().max(500).default(''),platform:z.string().max(100).default('all'),rubric:z.string().max(200).default(''),
  status:z.string().max(40).default(''),format:z.string().max(130).default(''),
  cursor:z.uuid().optional(),limit:z.coerce.number().int().min(1).max(200).default(100)
}).refine(v=>v.scope!=='calendar'||v.from&&v.to&&v.from<=v.to,{message:'Укажите границы календаря.'})
  .refine(v=>v.scope!=='search'||v.q.length>0,{message:'Укажите запрос для поиска.'})

export function registerMaterialWindow(app,db,user,visiblePostQuery){
  app.get('/api/posts/window',async req=>{
    const actor=await user(req),v=filters.parse(req.query)
    const conditions=[]
    if(v.org!=='all')conditions.push(sql`p.org_id=${v.org}`)
    if(v.cursor)conditions.push(sql`p.id>${v.cursor}::uuid`)
    if(v.rubric)conditions.push(sql`p.content->>'tag'=${v.rubric}`)
    if(v.status)conditions.push(sql`p.content->>'status'=${v.status}`)
    if(v.format)conditions.push(sql`coalesce(nullif(p.content->>'format',''),'none')=${v.format}`)
    if(v.platform!=='all')conditions.push(sql`((p.content->'platforms') ? ${v.platform} OR p.content->>'platform'=${v.platform})`)
    if(v.q)conditions.push(sql`strpos(lower(concat_ws(chr(10),p.title,p.body,p.content->>'tag',p.content->>'hashtags',
      (SELECT string_agg(value,chr(10)) FROM jsonb_each_text(coalesce(p.content->'versions','{}'))))),lower(${v.q}))>0`)
    const editionDays=sql`SELECT coalesce(p.content->'channelSchedule'->k.key->>'date',p.planned_on::text,'') AS day
      FROM jsonb_array_elements_text(coalesce(p.content->'platforms',jsonb_build_array(coalesce(p.content->>'platform','telegram')))) k(key)
      WHERE (${v.platform}='all' OR k.key=${v.platform})`
    if(v.scope==='calendar')conditions.push(sql`(
      (coalesce(p.content->'channelSchedule','{}'::jsonb)='{}'::jsonb AND p.planned_on BETWEEN ${v.from}::date AND ${v.to}::date)
      OR (p.content->'channelSchedule'<>'{}'::jsonb AND EXISTS(SELECT 1 FROM (${editionDays}) slots WHERE day BETWEEN ${v.from} AND ${v.to}))
      OR p.content->>'preparationDue' BETWEEN ${v.from} AND ${v.to} OR p.content->>'approvalDue' BETWEEN ${v.from} AND ${v.to}
      OR p.content->>'eventDate' BETWEEN ${v.from} AND ${v.to})`)
    if(v.scope==='bank')conditions.push(sql`((coalesce(p.content->'channelSchedule','{}'::jsonb)='{}'::jsonb AND p.planned_on IS NULL)
      OR (p.content->'channelSchedule'<>'{}'::jsonb AND EXISTS(SELECT 1 FROM (${editionDays}) slots WHERE day='')))`)
    const where=conditions.length?sql`AND ${sql.join(conditions,sql` AND `)}`:sql``
    const rows=(await db.execute(sql`${visiblePostQuery(actor.id)} ${where} ORDER BY p.id LIMIT ${v.limit+1}`)).rows
    return {items:rows.slice(0,v.limit).map(r=>r.post),next:rows.length>v.limit?rows[v.limit-1].post.id:null}
  })
}
