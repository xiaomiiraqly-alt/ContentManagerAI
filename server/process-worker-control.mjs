import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerProcessWorkerControl(app,db,user,fail){
  const path='/api/process-worker-control'
  const input=z.object({paused:z.boolean(),revision:z.number().int().positive()})
  function globalAdmin(actor){
    return sql`NOT EXISTS(SELECT 1 FROM organizations o WHERE NOT EXISTS(
      SELECT 1 FROM memberships m WHERE m.org_id=o.id AND m.user_id=${actor.id} AND m.role='admin'))`
  }
  app.get(path,async req=>{
    const actor=await user(req)
    return (await db.execute(sql`SELECT paused,revision,${globalAdmin(actor)} AS editable FROM process_worker_control WHERE singleton`)).rows[0]
  })
  app.put(path,async req=>{
    const actor=await user(req)
    const update=input.parse(req.body)
    const row=(await db.execute(sql`UPDATE process_worker_control SET paused=${update.paused},revision=revision+1,
      updated_at=now(),updated_by=${actor.id} WHERE singleton AND revision=${update.revision} AND ${globalAdmin(actor)}
      RETURNING paused,revision,true AS editable`)).rows[0]
    if(row)return row
    if(!(await db.execute(sql`SELECT ${globalAdmin(actor)} AS allowed`)).rows[0].allowed)
      fail(403,'Требуются права администратора всех учреждений')
    fail(409,'Настройку уже изменили. Проверьте текущее состояние.')
  })
}
