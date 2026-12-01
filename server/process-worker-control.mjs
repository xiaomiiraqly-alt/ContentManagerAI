import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerProcessWorkerControl(app,db,user,fail){
  const path='/api/process-worker-control'
  const input=z.object({paused:z.boolean(),revision:z.number().int().positive()})
  function globalAdmin(actor){
    return sql`NOT EXISTS(SELECT 1 FROM organizations o WHERE NOT EXISTS(
      SELECT 1 FROM memberships m WHERE m.org_id=o.id AND m.user_id=${actor.id} AND m.role='admin'))`
  }
  const operations=z.enum(['generation','monitoring','planning','batches','delivery'])
  async function scopes(tx,actor){
    const rows=(await tx.execute(sql`WITH admin_org AS (SELECT org_id FROM memberships WHERE user_id=${actor.id} AND role='admin')
      SELECT 'global' AS kind,'*' AS id,'Все учреждения' AS title WHERE ${globalAdmin(actor)}
      UNION ALL SELECT 'organization',o.id,o.name FROM organizations o JOIN admin_org m ON m.org_id=o.id
      UNION ALL SELECT 'channel',c.id,o.name||' · '||c.platform FROM channels c JOIN admin_org m USING(org_id) JOIN organizations o ON o.id=c.org_id
      UNION ALL SELECT 'scenario',p.id::text,o.name||' · '||(p.blueprint->>'name') FROM editorial_processes p JOIN admin_org m USING(org_id) JOIN organizations o ON o.id=p.org_id
      ORDER BY kind,title,id`)).rows
    return rows
  }
  app.get(path+'/switches',async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      const available=await scopes(tx,actor)
      const keys=new Set(available.map(s=>s.kind+'/'+s.id))
      const rules=(await tx.execute(sql`SELECT operation,scope_id,scope_type,enabled,revision FROM automation_switches`)).rows
      return {scopes:available,rules:rules.filter(r=>keys.has(r.scope_type+'/'+r.scope_id))}
    })
  })
  app.put(path+'/switches',async req=>{
    const actor=await user(req),v=z.object({operation:operations,kind:z.enum(['global','organization','channel','scenario']),id:z.string().min(1).max(200),revision:z.number().int().nonnegative(),enabled:z.boolean()}).parse(req.body)
    return db.transaction(async tx=>{
      if(!(await scopes(tx,actor)).some(s=>s.id===v.id && s.kind===v.kind))fail(403,'Недостаточно прав для изменения правила')
      const row=v.revision===0?await tx.execute(sql`INSERT INTO automation_switches(operation,scope_type,scope_id,enabled,updated_by)
        VALUES(${v.operation},${v.kind},${v.id},${v.enabled},${actor.id}) ON CONFLICT DO NOTHING RETURNING revision`):
        await tx.execute(sql`UPDATE automation_switches SET enabled=${v.enabled},revision=revision+1,updated_at=now(),updated_by=${actor.id}
          WHERE operation=${v.operation} AND scope_type=${v.kind} AND scope_id=${v.id} AND revision=${v.revision} RETURNING revision`)
      if(!row.rowCount)fail(409,'Правило изменилось. Обновите список.')
      return row.rows[0]
    },{isolationLevel:'repeatable read'})
  })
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
