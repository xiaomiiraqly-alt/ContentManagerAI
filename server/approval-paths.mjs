import {z} from 'zod'
import {sql} from 'drizzle-orm'
const steps=z.array(z.strictObject({title:z.string().trim().min(1).max(140),assigned:z.uuid()})).min(1).max(20)
export function registerApprovalPaths(app,db,user,access,fail){
 const base='/api/organizations/:org/approval-paths'
 async function owner(tx,org,id){
  if(!(await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${id} AND role='admin' FOR SHARE`)).rowCount)fail(403,'Маршруты настраивает владелец.')
 }
 app.get(base,async req=>{const actor=await user(req),org=req.params.org
  return db.transaction(async tx=>{await access(tx,actor,org)
   return {me:actor.id,paths:(await tx.execute(sql`SELECT name,steps,revision FROM organization_approval_paths WHERE org_id=${org} ORDER BY name`)).rows,
    people:(await tx.execute(sql`SELECT u.id,u.login,m.role FROM memberships m JOIN users u ON u.id=m.user_id AND NOT u.disabled WHERE org_id=${org} AND m.role IN ('editor','admin','approver') ORDER BY login`)).rows}
  })
 })
 app.put(base,async req=>{const actor=await user(req),org=req.params.org,v=z.strictObject({name:z.string().trim().min(1).max(100),steps,revision:z.int().nonnegative()}).parse(req.body)
  return db.transaction(async tx=>{await access(tx,actor,org,true);await owner(tx,org,actor.id)
   const eligible=(await tx.execute(sql`SELECT u.id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${org} AND NOT u.disabled AND m.role IN ('admin','editor','approver') FOR SHARE`)).rows
   if(v.steps.some(s=>!eligible.some(m=>m.id===s.assigned)))fail(422,'Выберите действующих сотрудников.')
   const changed=v.revision?await tx.execute(sql`UPDATE organization_approval_paths SET steps=${JSON.stringify(v.steps)}::jsonb,revision=revision+1 WHERE org_id=${org} AND name=${v.name} AND revision=${v.revision}`):
     await tx.execute(sql`INSERT INTO organization_approval_paths VALUES(${org},${v.name},${JSON.stringify(v.steps)}::jsonb,1) ON CONFLICT DO NOTHING`)
   if(!changed.rowCount)fail(409,'Маршрут изменился.')
   return {saved:true}
  })
 })
 const path=base+'/:id'
 async function material(tx,org,id){
  const m=(await tx.execute(sql`SELECT content->>'status' AS status,revision FROM materials WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
  if(!m)fail(404,'Материал недоступен.')
  return m
 }
 app.get(path,async req=>{const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
  return db.transaction(async tx=>{await access(tx,actor,org);await material(tx,org,id)
   return (await tx.execute(sql`SELECT ordinal,title,assigned,u.login,approved_at FROM material_approval_steps s JOIN users u ON u.id=s.assigned WHERE material_id=${id} ORDER BY ordinal`)).rows
  })
 })
 app.post(path,async req=>{const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
  const v=z.discriminatedUnion('action',[z.object({action:z.literal('install'),name:z.string().max(100),revision:z.int().positive()}),z.object({action:z.literal('approve'),ordinal:z.int().nonnegative(),revision:z.int().positive()})]).parse(req.body)
  return db.transaction(async tx=>{await access(tx,actor,org,true)
   const m=await material(tx,org,id)
   if(!['draft','review'].includes(m.status)||m.revision!==v.revision)fail(409,'Откройте актуальную редактируемую версию.')
   if(v.action==='install'){
    await owner(tx,org,actor.id)
    const template=(await tx.execute(sql`SELECT steps FROM organization_approval_paths WHERE org_id=${org} AND name=${v.name} FOR SHARE`)).rows[0]
    if(!template&&v.name)fail(404,'Маршрут недоступен.')
    await tx.execute(sql`DELETE FROM material_approval_steps WHERE material_id=${id}`)
    for(const [i,s] of (template?.steps||[]).entries())await tx.execute(sql`INSERT INTO material_approval_steps(material_id,ordinal,title,assigned) VALUES(${id},${i},${s.title},${s.assigned})`)
   }else{
    const approved=await tx.execute(sql`UPDATE material_approval_steps s SET approved_by=${actor.id},approved_at=coalesce(approved_at,now())
     WHERE material_id=${id} AND ordinal=${v.ordinal} AND assigned=${actor.id} AND NOT EXISTS(SELECT 1 FROM material_approval_steps prev WHERE prev.material_id=s.material_id AND prev.ordinal<s.ordinal AND prev.approved_by IS NULL)`)
    if(!approved.rowCount)fail(403,'Шаг назначен другому сотруднику или ожидает предыдущего шага.')
   }
   return {saved:true}
  })
 })
}
