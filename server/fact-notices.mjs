import {sql} from 'drizzle-orm'
import {z} from 'zod'
export function registerFactNotices(app,db,user,access,fail){
 const path='/api/fact-notices'
 app.get(path,async req=>{
  const actor=await user(req),org=z.string().max(120).parse(req.query.organization)
  return (await db.execute(sql`SELECT n.id::text,n.material_id AS material,p.title,n.old_claim AS conflict,p.content->>'status' AS status,
    n.created_at AS created FROM production_fact_notices n JOIN materials p ON p.id=n.material_id
    JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id} WHERE n.reviewed_at IS NULL
    AND (${org}='all' OR p.org_id=${org}) ORDER BY n.id DESC LIMIT 200`)).rows
 })
 app.post(path+'/:id/review',async req=>{
  const actor=await user(req),id=z.string().regex(/^\d{1,18}$/).parse(req.params.id)
  return db.transaction(async tx=>{
    const row=(await tx.execute(sql`SELECT p.org_id FROM production_fact_notices n JOIN materials p ON p.id=n.material_id WHERE n.id=${id} FOR UPDATE OF n`)).rows[0]
    if(!row)fail(404,'Оповещение недоступно.')
    await access(tx,actor,row.org_id,true)
    await tx.execute(sql`UPDATE production_fact_notices SET reviewed_at=now(),reviewed_by=${actor.id} WHERE id=${id} AND reviewed_at IS NULL`)
    return {reviewed:true}
  })
 })
}
