import {sql} from 'drizzle-orm'
import {z} from 'zod'
const task=z.strictObject({id:z.uuid(),revision:z.number().int().nonnegative(),org:z.string().min(1),title:z.string().trim().min(1).max(400),
  material:z.uuid().nullable(),assignee:z.uuid(),due:z.iso.date(),state:z.enum(['open','working','done'])})
const fields=sql`t.id,t.org_id AS org,t.material_id AS material,t.title,t.assignee,t.due_on::text AS due,t.state,t.revision,
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'login',u.login,'body',c.body,'at',c.created_at) ORDER BY c.created_at,c.id)
    FROM production_task_comments c JOIN users u ON u.id=c.author WHERE c.task_id=t.id),'[]') AS comments`
export function registerProductionTasks(app,db,user,access,fail){
  const base='/api/organizations/:org/production-tasks'
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.org
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      const people=(await tx.execute(sql`SELECT u.id,u.login FROM users u JOIN memberships m ON m.user_id=u.id
        WHERE m.org_id=${org} AND m.role IN ('editor','admin','approver') AND NOT u.disabled ORDER BY u.login`)).rows
      const rows=(await tx.execute(sql`SELECT ${fields} FROM production_tasks t WHERE t.org_id=${org}
        ORDER BY (state='done'),due_on,id`)).rows
      return {people,rows}
    })
  })
  app.put(base+'/:id',async req=>{
    const actor=await user(req),v=task.parse(req.body)
    if(v.org!==req.params.org || v.id!==req.params.id)fail(422,'Проверьте организацию задачи.')
    return db.transaction(async tx=>{
      await access(tx,actor,v.org,true)
      const allowed=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${v.org}
        AND u.id=${v.assignee} AND NOT u.disabled AND m.role IN ('editor','admin','approver') FOR SHARE`)
      if(!allowed.rowCount)fail(422,'Исполнитель недоступен.')
      if(v.material && !(await tx.execute(sql`SELECT 1 FROM materials WHERE org_id=${v.org} AND id=${v.material} FOR SHARE`)).rowCount)
        fail(422,'Материал недоступен.')
      const result=v.revision===0?await tx.execute(sql`INSERT INTO production_tasks(id,org_id,material_id,title,assignee,due_on,state,created_by)
        VALUES(${v.id},${v.org},${v.material},${v.title},${v.assignee},${v.due},${v.state},${actor.id}) ON CONFLICT DO NOTHING RETURNING revision`):
        await tx.execute(sql`UPDATE production_tasks SET title=${v.title},assignee=${v.assignee},due_on=${v.due},state=${v.state},revision=revision+1
          WHERE id=${v.id} AND org_id=${v.org} AND material_id IS NOT DISTINCT FROM ${v.material}::uuid AND revision=${v.revision} RETURNING revision`)
      if(!result.rowCount)fail(409,'Задача изменилась. Обновите список.')
      return result.rows[0]
    })
  })
  app.post(base+'/:id/comments',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    const v=z.strictObject({id:z.uuid(),body:z.string().trim().min(1).max(4000)}).parse(req.body)
    return db.transaction(async tx=>{
      await access(tx,actor,org,true)
      const target=await tx.execute(sql`SELECT id FROM production_tasks WHERE id=${id} AND org_id=${org} FOR SHARE`)
      if(!target.rowCount)fail(404,'Задача недоступна.')
      const result=await tx.execute(sql`INSERT INTO production_task_comments VALUES(${v.id},${id},${actor.id},${v.body},now())
        ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE production_task_comments.author=excluded.author AND
        production_task_comments.task_id=excluded.task_id AND production_task_comments.body=excluded.body RETURNING id`)
      if(!result.rowCount)fail(409,'Идентификатор ответа занят.')
      return result.rows[0]
    })
  })
}
