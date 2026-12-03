import {registerCalendarContext} from './calendar-context.mjs'
import {registerApprovalPaths} from './approval-paths.mjs'
import {registerEvidence} from './intake-evidence.mjs'
import {registerFactNotices} from './fact-notices.mjs'
import {registerBotSettings} from './intake-bot-settings.mjs'
import {registerQuestions} from './intake-questions.mjs'
import {registerIdeaRanking} from './idea-ranking.mjs'
import {registerIntakeBots} from './intake-bots.mjs'
import {registerJointPlan} from './joint-plan.mjs'
import {registerCalendarChanges} from './calendar-changes.mjs'
import {registerEcologyPlanning} from './ecology-planning.mjs'
import {randomUUID} from 'node:crypto'
import {registerProductionTasks} from './production-tasks.mjs'
import {registerIntakeProduction} from './intake-production.mjs'
import {intakeCategories} from '../src/intake-categories.js'
import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const date = z.union([z.iso.date(),z.literal('')])
const ids = z.array(z.uuid()).max(200).refine(items=>new Set(items).size===items.length)
const url = z.string().trim().max(2048).refine(value=>{
  if(!value)return true
  try{
    const parsed=new URL(value)
    return ['https:','http:'].includes(parsed.protocol) && !parsed.username && !parsed.password
  }catch{return false}
})
const fact = z.strictObject({
  id:z.uuid(),kind:z.enum(['statement','quantity','quote']),claim:z.string().trim().min(1).max(2000),
  sourceUrl:url,sourceDate:date,excerpt:z.string().trim().max(4000),validUntil:date,
  state:z.enum(['unconfirmed','confirmed','disputed','outdated']),materialIds:ids,
}).refine(f=>f.state!=='confirmed' || Boolean(f.sourceUrl && f.sourceDate && f.excerpt))
const event = z.strictObject({
  revision:z.number().int().nonnegative(),mutation:z.uuid(),title:z.string().trim().min(1).max(240),
  organizer:z.string().trim().max(500).optional(),attachmentIds:z.array(z.uuid()).max(10).optional(),ownerId:z.uuid().nullable().optional(),description:z.string().trim().max(8000),eventDate:date,validUntil:date,materialIds:ids,facts:z.array(fact).max(80),
}).refine(e=>(!e.eventDate || !e.validUntil || e.validUntil>=e.eventDate) &&
  new Set(e.facts.map(f=>f.id)).size===e.facts.length && e.facts.every(f=>f.materialIds.every(id=>e.materialIds.includes(id))))
const tracking = z.strictObject({
  revision:z.number().int().nonnegative(),status:z.enum(['new','processing','waiting','processed']),
  requestedDetails:z.string().trim().max(4000),assignee:z.uuid().nullable()
}).refine(row=>row.status!=='waiting' || Boolean(row.requestedDetails))
const list = z.object({q:z.string().trim().max(180).default(''),offset:z.coerce.number().int().min(0).max(1000000).default(0)})

export function registerProductionEvents(app,db,user,fail,{env=process.env,transport,read,generate}={}){
  const orgBase='/api/organizations/:org'
  const events=orgBase+'/production-events'
  const intake=orgBase+'/intake-tracking'
  async function access(tx,actor,org,write=false){
    const row=(await tx.execute(sql`SELECT role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE org_id=${org} AND u.id=${actor.id} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
    if(!row || (write && !['editor','approver','admin'].includes(row.role)))fail(403,'Недостаточно прав в организации.')
  }
  registerCalendarContext(app,db,user)
  registerApprovalPaths(app,db,user,access,fail)
  registerEvidence(app,db,user,access,fail,env,read)
  registerFactNotices(app,db,user,access,fail)
  registerBotSettings(app,db,user,fail,env)
  registerQuestions(app,db,user,access,fail,env,transport)
  registerIntakeBots(app,db,fail,env,transport)
  registerIdeaRanking(app,db,user,access,fail,generate)
  registerJointPlan(app,db,user,access,fail)
  registerEcologyPlanning(app,db,user,access,fail)
  registerCalendarChanges(app,db,user,access,fail)
  registerProductionTasks(app,db,user,access,fail)
  registerIntakeProduction(app,db,user,access,fail,generate)
  app.get(events,async req=>{
    const actor=await user(req),org=req.params.org,{q,offset}=list.parse(req.query)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      return (await tx.execute(sql`SELECT id,title,event_date::text AS "eventDate",revision,legacy FROM (
          SELECT id,title,event_date,revision,updated_at,false AS legacy FROM production_events WHERE org_id=${org}
          UNION ALL
          SELECT e.id,e.title,e.event_date,e.fact_revision,e.created_at,true FROM editorial_events e
            WHERE EXISTS(SELECT 1 FROM materials m WHERE m.event_id=e.id AND m.org_id=${org})
        ) available WHERE strpos(lower(title),lower(${q}))>0 ORDER BY updated_at DESC NULLS LAST,id,legacy LIMIT 50 OFFSET ${offset}`)).rows
    })
  })
  app.get(events+'/legacy/:id',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      const rows=(await tx.execute(sql`SELECT e.id,e.title,e.shared_fact,e.event_date::text AS "eventDate",m.id AS "materialId",m.title AS "materialTitle"
        FROM editorial_events e JOIN materials m ON m.event_id=e.id AND m.org_id=${org}
        WHERE e.id=${id} ORDER BY m.title,m.id`)).rows
      if(!rows.length)fail(404,'Информационный повод недоступен.')
      return {legacy:true,id:rows[0].id,title:rows[0].title,eventDate:rows[0].eventDate,description:rows[0].shared_fact,
        materials:rows.map(m=>({id:m.materialId,title:m.materialTitle}))}
    })
  })
  app.get(events+'/materials',async req=>{
    const actor=await user(req),org=req.params.org,{q,offset}=list.parse(req.query)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      return (await tx.execute(sql`SELECT id,title FROM materials WHERE org_id=${org}
        AND strpos(lower(title),lower(${q}))>0 ORDER BY title,id LIMIT 50 OFFSET ${offset}`)).rows
    })
  })
  app.get(events+'/for-material/:materialId',async req=>{
    const actor=await user(req),org=req.params.org,material=z.uuid().parse(req.params.materialId)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      if(!(await tx.execute(sql`SELECT id FROM materials WHERE id=${material} AND org_id=${org} FOR SHARE`)).rowCount)
        fail(404,'Материал недоступен.')
      return (await tx.execute(sql`SELECT e.id AS "eventId",e.title AS "eventTitle",f.id,f.kind,f.claim,f.state,
        f.source_url AS "sourceUrl",coalesce(f.source_date::text,'') AS "sourceDate",f.excerpt,
        coalesce(least(e.valid_until,f.valid_until)::text,'') AS "validUntil",u.login AS "checkedBy",f.checked_at AS "checkedAt"
        FROM production_fact_materials l JOIN production_events e ON e.id=l.event_id AND e.org_id=${org}
        JOIN production_event_facts f ON f.event_id=l.event_id AND f.id=l.fact_id
        LEFT JOIN users u ON u.id=f.checked_by WHERE l.material_id=${material}
        ORDER BY e.title,e.id,f.ordinal,f.id`)).rows
    })
  })
  app.get(events+'/:id',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      const header=(await tx.execute(sql`SELECT id,title,description,coalesce(event_date::text,'') AS "eventDate",
        coalesce(valid_until::text,'') AS "validUntil",proposal,organizer,attachment_ids AS "attachmentIds",owner_id AS "ownerId",revision FROM production_events WHERE id=${id} AND org_id=${org} FOR SHARE`)).rows[0]
      if(!header)fail(404,'Информационный повод недоступен.')
      const materials=(await tx.execute(sql`SELECT m.id,m.title FROM production_event_materials l JOIN materials m ON m.id=l.material_id
        WHERE l.event_id=${id} AND m.org_id=${org} ORDER BY m.title,m.id`)).rows
      const facts=(await tx.execute(sql`SELECT f.id,f.kind,f.claim,f.source_url AS "sourceUrl",coalesce(f.source_date::text,'') AS "sourceDate",
        f.excerpt,coalesce(f.valid_until::text,'') AS "validUntil",f.state,u.login AS "checkedBy",f.checked_at AS "checkedAt",
        ARRAY(SELECT l.material_id FROM production_fact_materials l JOIN materials m ON m.id=l.material_id WHERE l.event_id=f.event_id
          AND l.fact_id=f.id AND m.org_id=${org} ORDER BY l.material_id) AS "materialIds"
        FROM production_event_facts f LEFT JOIN users u ON u.id=f.checked_by WHERE f.event_id=${id} ORDER BY f.ordinal,f.id`)).rows
      const assets=(await tx.execute(sql`SELECT DISTINCT a.id,a.name,a.state FROM production_intake_links l JOIN materials m ON m.id=l.intake_id
        CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(m.content->'intakeAssetIds',jsonb_build_array(m.content->>'intakeAssetId'))) f(id)
        JOIN assets a ON a.id::text=f.id AND a.org_id=${org} WHERE l.event_id=${id} UNION SELECT a.id,a.name,a.state FROM assets a WHERE a.org_id=${org} AND ${JSON.stringify(header.attachmentIds)}::jsonb ? a.id::text ORDER BY name,id`)).rows
      return {...header,materials,facts,assets}
    })
  })
  app.put(events+'/:id',{bodyLimit:1024*1024},async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id),data=event.parse(req.body)
    const hash=createHash('sha256').update(JSON.stringify(data)).digest('hex')
    return db.transaction(async tx=>{
      await access(tx,actor,org,true)
      // Serialize creation as well as updates/retries of one aggregate.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id},0))`)
      const previous=(await tx.execute(sql`SELECT org_id,revision,last_mutation,mutation_hash FROM production_events WHERE id=${id} FOR UPDATE`)).rows[0]
      if(previous && previous.org_id!==org)fail(404,'Информационный повод недоступен.')
      if(previous?.last_mutation===data.mutation && previous.mutation_hash===hash)return {id,revision:previous.revision}
      if((previous?.revision ?? 0)!==data.revision || previous?.last_mutation===data.mutation)fail(409,'Карточка изменилась. Откройте актуальную версию.')
      const materialIds=sql`SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(data.materialIds)}::jsonb)`
      const found=await tx.execute(sql`SELECT id FROM materials WHERE org_id=${org} AND id IN (${materialIds}) ORDER BY id FOR SHARE`)
      if(found.rowCount!==data.materialIds.length)fail(422,'Выберите материалы этой организации.')
      if(data.ownerId && !(await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE org_id=${org} AND u.id=${data.ownerId} AND m.role IN ('editor','admin','approver') AND NOT u.disabled FOR SHARE`)).rowCount)
        fail(422,'Ответственный недоступен.')
      await tx.execute(sql`INSERT INTO production_events(id,org_id,title,description,event_date,valid_until,updated_by,last_mutation,mutation_hash,owner_id)
        VALUES(${id},${org},${data.title},${data.description},nullif(${data.eventDate},'')::date,nullif(${data.validUntil},'')::date,${actor.id},${data.mutation},${hash},${data.ownerId===undefined?actor.id:data.ownerId})
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,event_date=excluded.event_date,
          owner_id=CASE WHEN ${data.ownerId===undefined} THEN production_events.owner_id ELSE excluded.owner_id END,valid_until=excluded.valid_until,updated_by=excluded.updated_by,updated_at=now(),revision=production_events.revision+1,
          last_mutation=excluded.last_mutation,mutation_hash=excluded.mutation_hash`)
      if(data.attachmentIds){
        const found=await tx.execute(sql`SELECT 1 FROM assets WHERE org_id=${org} AND state IN ('clean','quarantine') AND ${JSON.stringify(data.attachmentIds)}::jsonb ? id::text FOR SHARE`)
        if(found.rowCount!==data.attachmentIds.length)fail(422,'Выберите доступные оригиналы своей организации.')
      }
      await tx.execute(sql`UPDATE production_events SET organizer=coalesce(${data.organizer??null},organizer),
        attachment_ids=coalesce(${data.attachmentIds?JSON.stringify(data.attachmentIds):null}::jsonb,attachment_ids) WHERE id=${id}`)
      await tx.execute(sql`INSERT INTO production_event_materials SELECT ${id},value::uuid FROM jsonb_array_elements_text(${JSON.stringify(data.materialIds)}::jsonb)
        ON CONFLICT DO NOTHING`)
      const rows=data.facts.map((f,ordinal)=>({...f,ordinal}))
      const records=sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(id uuid,kind text,claim text,"sourceUrl" text,
        "sourceDate" text,excerpt text,"validUntil" text,state text,ordinal integer,"materialIds" jsonb)`
      await tx.execute(sql`DELETE FROM production_event_facts WHERE event_id=${id} AND id NOT IN (SELECT x.id FROM ${records})`)
      const sameEvidence=sql`(f.state,f.kind,f.claim,f.source_url,f.source_date,f.excerpt,f.valid_until) IS NOT DISTINCT FROM
        (excluded.state,excluded.kind,excluded.claim,excluded.source_url,excluded.source_date,excluded.excerpt,excluded.valid_until)`
      await tx.execute(sql`INSERT INTO production_event_facts AS f
        SELECT ${id},x.id,x.ordinal,x.claim,x.kind,x."sourceUrl",nullif(x."sourceDate",'')::date,x.excerpt,nullif(x."validUntil",'')::date,x.state,
          CASE WHEN x.state='confirmed' THEN ${actor.id}::uuid END,CASE WHEN x.state='confirmed' THEN now() END FROM ${records}
        ON CONFLICT(event_id,id) DO UPDATE SET ordinal=excluded.ordinal,claim=excluded.claim,kind=excluded.kind,source_url=excluded.source_url,
          source_date=excluded.source_date,excerpt=excluded.excerpt,valid_until=excluded.valid_until,state=excluded.state,
          checked_by=CASE WHEN ${sameEvidence} THEN f.checked_by ELSE excluded.checked_by END,
          checked_at=CASE WHEN ${sameEvidence} THEN f.checked_at ELSE excluded.checked_at END`)
      await tx.execute(sql`DELETE FROM production_event_materials WHERE event_id=${id} AND material_id NOT IN (${materialIds})`)
      await tx.execute(sql`DELETE FROM production_fact_materials WHERE event_id=${id}`)
      await tx.execute(sql`INSERT INTO production_fact_materials SELECT ${id},x.id,m.value::uuid FROM ${records}
        CROSS JOIN LATERAL jsonb_array_elements_text(x."materialIds") m(value)`)
      return {id,revision:data.revision+1}
    })
  })
  app.get(intake,async req=>{
    const actor=await user(req),org=req.params.org
    const {q,offset,status,owner,category}=list.extend({
      status:z.enum(['all','new','processing','waiting','processed']).default('all'),
      category:z.enum(['all','unsorted',...Object.keys(intakeCategories)]).default('all'),
      owner:z.enum(['all','mine','unassigned']).default('all')
    }).parse(req.query)
    return db.transaction(async tx=>{
      await access(tx,actor,org)
      const rows=await tx.execute(sql`SELECT m.id,m.title,m.body,m.content->'intakeOrigin' AS origin,coalesce(t.status,'new') AS status,t.assignee,
        s.state AS "sortingState",s.category,s.detail AS "sortingDetail",s.model AS "sortingModel",
        EXISTS(SELECT 1 FROM intake_bot_questions b WHERE b.material_id=m.id) AS "hasCorrespondence",
        coalesce(t.requested_details,'') AS "requestedDetails",coalesce(t.revision,0) AS revision
        FROM materials m LEFT JOIN intake_tracking t ON t.material_id=m.id LEFT JOIN intake_sorting s ON s.material_id=m.id
        WHERE m.org_id=${org} AND m.content->>'intake'='true' AND NOT EXISTS(SELECT 1 FROM intake_merges g WHERE g.child_id=m.id)
        AND ${category==='all'?sql`true`:category==='unsorted'?sql`s.category IS NULL`:sql`s.category=${category}`}
        AND ${status==='all'?sql`true`:sql`coalesce(t.status,'new')=${status}`}
        AND ${owner==='mine'?sql`t.assignee=${actor.id}`:owner==='unassigned'?sql`t.assignee IS NULL`:sql`true`}
        AND strpos(lower(m.title),lower(${q}))>0 ORDER BY m.title,m.id LIMIT 50 OFFSET ${offset}`)
      const people=await tx.execute(sql`SELECT u.id,u.login FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.org_id=${org} AND NOT u.disabled ORDER BY u.login`)
      return {rows:rows.rows,people:people.rows}
    })
  })
  app.post(intake+'/:id/sort',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      await access(tx,actor,org,true)
      if(!(await tx.execute(sql`SELECT 1 FROM materials WHERE org_id=${org} AND id=${id} AND content->>'intake'='true' FOR SHARE`)).rowCount)
        fail(404,'Входящий материал недоступен.')
      await tx.execute(sql`INSERT INTO intake_sorting(material_id) VALUES(${id}) ON CONFLICT(material_id) DO UPDATE SET
        state='queued',category=NULL,model=NULL,detail=NULL,failures=0,lease=NULL,next_at=now()
        WHERE intake_sorting.state NOT IN ('queued','running')`)
      return {queued:true}
    })
  })
  app.put(intake+'/:id',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id),data=tracking.parse(req.body)
    return db.transaction(async tx=>{
      await access(tx,actor,org,true)
      const row=await tx.execute(sql`SELECT id FROM materials WHERE id=${id} AND org_id=${org} AND content->>'intake'='true' FOR UPDATE`)
      if(!row.rowCount)fail(404,'Входящий материал недоступен.')
      if(data.assignee && !(await tx.execute(sql`SELECT u.id FROM memberships m JOIN users u ON u.id=m.user_id WHERE
        m.org_id=${org} AND u.id=${data.assignee} AND NOT u.disabled FOR SHARE OF m,u`)).rowCount)fail(422,'Исполнитель недоступен в организации.')
      const prev=(await tx.execute(sql`SELECT * FROM intake_tracking WHERE material_id=${id}`)).rows[0]
      if(prev && prev.status===data.status && prev.assignee===data.assignee && prev.requested_details===data.requestedDetails)return {revision:prev.revision}
      if((prev?.revision ?? 0)!==data.revision)fail(409,'Состояние входящего изменилось. Обновите список.')
      await tx.execute(sql`INSERT INTO intake_tracking(material_id,status,requested_details,assignee,updated_by)
        VALUES(${id},${data.status},${data.requestedDetails},${data.assignee},${actor.id}) ON CONFLICT(material_id)
        DO UPDATE SET status=excluded.status,requested_details=excluded.requested_details,assignee=excluded.assignee,
          updated_by=excluded.updated_by,updated_at=now(),revision=intake_tracking.revision+1`)
      if(data.status==='waiting' && data.assignee){
        await tx.execute(sql`INSERT INTO production_tasks(id,org_id,material_id,title,assignee,due_on,state,created_by,intake_request)
          VALUES(${randomUUID()},${org},${id},${data.requestedDetails.slice(0,400)},${data.assignee},(now() AT TIME ZONE 'Europe/Moscow')::date,'open',${actor.id},true)
          ON CONFLICT(material_id) WHERE intake_request DO UPDATE SET title=excluded.title,assignee=excluded.assignee,
          state='open',revision=production_tasks.revision+1`)
      }else await tx.execute(sql`UPDATE production_tasks SET state='done',revision=revision+1 WHERE material_id=${id} AND intake_request AND state<>'done'`)
      return {revision:data.revision+1}
    })
  })
}
