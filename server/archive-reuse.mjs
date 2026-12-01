import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerArchiveReuse(app,db,user,fail){
  app.post('/api/organizations/:id/archive/:source/reuse',async req=>{
    const actor=await user(req),source=z.uuid().parse(req.params.source)
    const {date,title}=z.object({date:z.iso.date(),title:z.string().trim().min(1).max(180)}).parse(req.body)
    return db.transaction(async tx=>{
      const row=(await tx.execute(sql`SELECT a.original_text,a.source_url,(a.published_at AT TIME ZONE 'Europe/Moscow')::date::text AS cited,
        c.platform,c.org_id,member.role FROM publication_archive a JOIN channels c ON c.id=a.channel_id
        JOIN memberships member ON member.org_id=c.org_id AND member.user_id=${actor.id}
        WHERE a.id=${source} AND c.org_id=${req.params.id} FOR SHARE OF member,a`)).rows[0]
      if(!row)fail(404,'Публикация недоступна')
      if(!['editor','admin','approver'].includes(row.role))fail(403,'Недостаточно прав для создания материала')
      const url=row.source_url?new URL(row.source_url):null
      if(url?.username||url?.password)fail(422,'В ссылке архивной публикации указаны данные доступа')
      const content={organization:row.org_id,title,body:row.original_text,date,time:'',status:'draft',placed:[],
        platforms:[row.platform],tag:'',sources:row.source_url?[{id:randomUUID(),url:row.source_url,date:row.cited,excerpt:row.original_text.slice(0,4000)}]:[]}
      const saved=await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,planned_on,content,archive_source_id,archive_plan_date)
        VALUES(${randomUUID()},${row.org_id},${title},${row.original_text},${date}::date,${JSON.stringify(content)}::jsonb,${source},${date}::date)
        ON CONFLICT(archive_source_id,archive_plan_date) DO NOTHING RETURNING id`)
      if(saved.rowCount)return {id:saved.rows[0].id,created:true}
      const existing=await tx.execute(sql`SELECT id FROM materials WHERE archive_source_id=${source} AND archive_plan_date=${date}::date`)
      return {id:existing.rows[0].id,created:false}
    })
  })
}
