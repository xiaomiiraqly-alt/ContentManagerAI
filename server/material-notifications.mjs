import {sql} from 'drizzle-orm'
import {z} from 'zod'

const scope=z.string().min(1).max(120).default('all')
const read=z.object({
  material:z.uuid(),kind:z.enum(['assignment','revision-overdue','approval','preparation-overdue','placement-overdue']),
  occurrence:z.string().min(1).max(100)
})

// Compute notices from the current material. A completed task or publication
// disappears immediately, including when another session changed its state.
function notices(actor,organization,material=null){
  return sql`WITH cards AS (
    SELECT p.id,p.org_id,o.name,p.title,p.revision,p.planned_on,p.content,
      coalesce(p.content->>'status','draft') AS status,m.role,
      to_char(now() AT TIME ZONE 'Europe/Moscow','HH24:MI') AS minute,
      (now() AT TIME ZONE 'Europe/Moscow')::date AS today
    FROM materials p JOIN organizations o ON o.id=p.org_id
    JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor}
    WHERE (${organization}='all' OR p.org_id=${organization})
      ${material ? sql`AND p.id=${material}` : sql``}
  ), notices AS (
    SELECT c.id,c.org_id,c.name,c.title,n.kind,n.occurrence,n.due,n.priority
    FROM cards c LEFT JOIN revision_tasks t ON t.material_id=c.id AND NOT t.closed AND t.assignee=${actor}
    CROSS JOIN LATERAL (VALUES
      ('revision-overdue',t.returned_revision||'/'||t.revision,t.due_on::text,0,t.due_on<c.today),
      ('placement-overdue',concat_ws(' ',c.planned_on::text,nullif(c.content->>'time','')),c.planned_on::text,1,
        (c.planned_on<c.today OR (c.planned_on=c.today AND nullif(c.content->>'time','')<c.minute))
        AND c.status IN ('draft','review','ready')),
      ('preparation-overdue',c.content->>'preparationDue',c.content->>'preparationDue',2,
        c.status='draft' AND nullif(c.content->>'preparationDue','')<c.today::text),
      ('approval',c.revision::text,nullif(c.content->>'approvalDue',''),3,
        c.status='review' AND c.role IN ('approver','admin')),
      ('assignment',t.returned_revision||'/'||t.revision,t.due_on::text,4,t.due_on>=c.today)
    ) AS n(kind,occurrence,due,priority,applies) WHERE n.applies
  )`
}

export function registerMaterialNotifications(app,db,user,fail){
  app.get('/api/material-notifications',async req=>{
    const actor=await user(req),organization=scope.parse(req.query.organization)
    const result=await db.execute(sql`${notices(actor.id,organization)}
      SELECT n.id AS material,n.org_id AS organization,n.name AS "organizationName",n.title,n.kind,n.due,n.occurrence
      FROM notices n WHERE NOT EXISTS (
        SELECT 1 FROM material_notification_reads r WHERE r.user_id=${actor.id}
          AND r.material_id=n.id AND r.kind=n.kind AND r.occurrence=n.occurrence)
      ORDER BY priority,due NULLS LAST,title,id LIMIT 51`)
    return {rows:result.rows.slice(0,50),hasMore:result.rows.length>50}
  })
  app.put('/api/material-notifications/read',async req=>{
    const actor=await user(req),item=read.parse(req.body)
    const result=await db.execute(sql`${notices(actor.id,'all',item.material)}
      INSERT INTO material_notification_reads(user_id,material_id,kind,occurrence)
      SELECT ${actor.id},n.id,n.kind,n.occurrence FROM notices n
      WHERE n.kind=${item.kind} AND n.occurrence=${item.occurrence}
      ON CONFLICT(user_id,material_id,kind) DO UPDATE SET occurrence=excluded.occurrence
      RETURNING material_id`)
    if(!result.rowCount)fail(409,'Уведомление уже изменилось. Обновите список.')
    return {read:true}
  })
}
