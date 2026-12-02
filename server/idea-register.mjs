import {sql} from 'drizzle-orm'
import {z} from 'zod'
const text=z.string().trim().max(2000)
const fields=z.strictObject({id:z.uuid(),revision:z.number().int().nonnegative(),title:z.string().trim().min(1).max(180),description:z.string().max(30000),
  rubric:z.string().trim().max(120),platforms:z.array(z.string().max(64)).min(1).max(64).refine(a=>a.length===new Set(a).size),
  format:text,season:text,priority:text,origin:text,stage:z.enum(['new','research','ready','archived'])})

export function registerIdeaRegister(app,db,user,fail){
 const base='/api/organizations/:id/ideas'
 async function access(tx,req,write=false){
   const org=z.string().max(120).parse(req.params.id),actor=await user(req)
   const role=(await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${org} AND user_id=${actor.id} FOR SHARE`)).rows[0]?.role
   if(!role||write&&!['editor','admin','approver'].includes(role))fail(403,'Недостаточно прав организации.')
   return org
 }
 app.get(base,async req=>{
   const org=await access(db,req),page=z.coerce.number().int().min(0).max(100000).default(0).parse(req.query.page)
   const rows=(await db.execute(sql`SELECT i.*,ARRAY(SELECT p.material_id FROM idea_publications p JOIN materials m ON m.id=p.material_id WHERE p.idea_id=i.id AND m.org_id=i.org_id ORDER BY m.title,p.material_id) AS materials
     FROM editorial_ideas i WHERE org_id=${org} ORDER BY updated_at DESC,id LIMIT 31 OFFSET ${page*30}`)).rows
   return {items:rows.slice(0,30),more:rows.length>30}
 })
 app.put(base,async req=>db.transaction(async tx=>{
   const org=await access(tx,req,true),v=fields.parse(req.body)
   const channels=await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} AND platform IN(SELECT jsonb_array_elements_text(${JSON.stringify(v.platforms)}::jsonb))`)
   if(channels.rowCount!==v.platforms.length)fail(422,'Выберите каналы этой организации.')
   const platforms=sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(v.platforms)}::jsonb))`
   const result=v.revision===0?await tx.execute(sql`INSERT INTO editorial_ideas(id,org_id,title,description,rubric,platforms,format,season,priority,origin,stage)
     VALUES(${v.id},${org},${v.title},${v.description},${v.rubric},${platforms},${v.format},${v.season},${v.priority},${v.origin},${v.stage}) ON CONFLICT DO NOTHING RETURNING *`):
     await tx.execute(sql`UPDATE editorial_ideas SET title=${v.title},description=${v.description},rubric=${v.rubric},platforms=${platforms},format=${v.format},season=${v.season},
       priority=${v.priority},origin=${v.origin},stage=${v.stage},updated_at=now(),revision=revision+1 WHERE id=${v.id} AND org_id=${org} AND revision=${v.revision} RETURNING *`)
   if(!result.rowCount)fail(409,'Идея изменилась. Обновите список.')
   return result.rows[0]
 }))
 app.post(base+'/:idea/material',async req=>db.transaction(async tx=>{
   const org=await access(tx,req,true),idea=z.uuid().parse(req.params.idea),{id,revision}=z.strictObject({id:z.uuid(),revision:z.number().int().positive()}).parse(req.body)
   const row=(await tx.execute(sql`SELECT * FROM editorial_ideas WHERE org_id=${org} AND id=${idea} FOR UPDATE`)).rows[0]
   if(!row)fail(404,'Идея недоступна.')
   const existing=(await tx.execute(sql`SELECT 1 FROM idea_publications l JOIN materials m ON m.id=l.material_id WHERE l.idea_id=${idea} AND m.org_id=${org} AND m.id=${id}`)).rows[0]
   if(existing)return {id}
   if(row.revision!==revision||row.stage==='archived')fail(409,'Идея изменилась или находится в архиве.')
   const content={title:row.title,body:row.description,organization:org,tag:row.rubric,platforms:row.platforms,platform:row.platforms[0],format:row.format,status:'draft',date:'',versions:{},placed:[],
     ideaDetails:{season:row.season,priority:row.priority,origin:row.origin,stage:row.stage}}
   const result=await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content) VALUES(${id},${org},${row.title},${row.description},${JSON.stringify(content)}::jsonb) ON CONFLICT DO NOTHING RETURNING id`)
   if(!result.rowCount)fail(409,'Идентификатор материала занят.')
   await tx.execute(sql`INSERT INTO idea_publications VALUES(${idea},${id})`)
   return {id}
 }))
}
