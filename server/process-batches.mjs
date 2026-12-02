import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {advanceProcess} from '../src/process-graph.js'

const uuid=z.uuid(),revision=z.number().int().positive()
const selection=z.array(z.object({id:uuid,revision,kind:z.enum(['event','candidate']).optional()})).min(1).max(50)
const create=z.object({id:uuid,name:z.string().trim().min(1).max(180),definitionId:uuid,definitionRevision:revision,
  tokenLimit:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().default(null),materials:selection})
const command=z.object({action:z.enum(['cancel','retry','pause','resume']),revision})

function materialInput(snapshot){
  return JSON.stringify({title:snapshot.title,body:snapshot.body,date:snapshot.date,tag:snapshot.tag,platforms:snapshot.platforms,
    editorialBrief:snapshot.editorialBrief,sources:snapshot.sources??[],facts:snapshot.facts??[],sourceConflict:snapshot.sourceConflict})
}

export function registerProcessBatches(app,db,user,fail){
  const base='/api/organizations/:id/process-batches'
  async function access(tx,org,actor,write){
    const row=(await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${org} AND user_id=${actor.id} FOR SHARE`)).rows[0]
    if(!row || (write&&!['editor','admin','approver'].includes(row.role)))fail(403,'Недостаточно прав для пакетной подготовки')
  }

  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    const {page}=z.object({page:z.coerce.number().int().min(0).max(1000000).default(0)}).parse(req.query)
    return db.transaction(async tx=>{
      await access(tx,org,actor,false)
      const records=(await tx.execute(sql`SELECT id,name,revision,cancelled,paused,token_limit::float8 AS "tokenLimit" FROM editorial_process_batches
        WHERE org_id=${org} ORDER BY created_at DESC,id LIMIT 21 OFFSET ${page*20}`)).rows
      const batches=records.slice(0,20).map(row=>({...row,items:[]}))
      if(batches.length){
        const byId=new Map(batches.map(row=>[row.id,row]))
        const items=(await tx.execute(sql`SELECT r.batch_id,r.id AS "runId",r.source_snapshot->>'id' AS "materialId",
          r.source_snapshot->>'title' AS title,r.source_revision AS "sourceRevision",r.state,r.paused,
          coalesce(usage.tokens,0)::float8 AS tokens,usage.unknown_usage AS "unknownUsage"
          FROM editorial_process_runs r LEFT JOIN LATERAL (
            SELECT sum(o.tokens) AS tokens,count(*) FILTER(WHERE o.tokens IS NULL)::int AS unknown_usage
            FROM ai_operations o WHERE o.process_run_id=r.id AND o.org_id=r.org_id
          ) usage ON true WHERE r.org_id=${org} AND r.batch_id IN (
            SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(batches.map(b=>b.id))}::jsonb)
          ) ORDER BY r.batch_id,r.batch_position`)).rows
        for(const {batch_id,...item} of items)byId.get(batch_id).items.push(item)
      }
      return {batches,hasMore:records.length>20}
    },{isolationLevel:'repeatable read'})
  })

  app.get(base+'/inputs',async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await access(tx,org,actor,true)
      return (await tx.execute(sql`SELECT id,title,event_date::text AS date,revision,'event' AS kind FROM production_events WHERE org_id=${org}
        UNION ALL SELECT id,title,published_at::date::text,research_revision,'candidate' FROM feed_candidates WHERE org_id=${org} AND decision='pending'
        ORDER BY date DESC NULLS LAST,title,id`)).rows
    })
  })

  app.post(base,async req=>{
    const actor=await user(req),org=req.params.id
    const data=create.parse(req.body)
    if(new Set(data.materials.map(row=>row.id)).size!==data.materials.length)fail(422,'Материал дважды включён в пакет')
    const members=JSON.stringify(data.materials)
    return db.transaction(async tx=>{
      await access(tx,org,actor,true)
      async function replay(){
        const row=(await tx.execute(sql`SELECT id,revision FROM editorial_process_batches
          WHERE id=${data.id} AND org_id=${org} AND created_by=${actor.id} AND name=${data.name}
          AND definition_id=${data.definitionId} AND definition_revision=${data.definitionRevision}
          AND token_limit IS NOT DISTINCT FROM ${data.tokenLimit}::bigint AND selection=${members}::jsonb`)).rows[0]
        if(row)return row
        fail(409,'Идентификатор пакета уже используется')
      }
      if((await tx.execute(sql`SELECT id FROM editorial_process_batches WHERE id=${data.id}`)).rowCount)return replay()
      const gate=(await tx.execute(sql`SELECT paused OR NOT automation_allowed('batches',${org},NULL,${data.definitionId}::text) AS paused FROM process_worker_control WHERE singleton FOR SHARE`)).rows[0]
      if(!gate || gate.paused)fail(409,'Автоматизация приостановлена')
      const def=(await tx.execute(sql`SELECT blueprint FROM editorial_processes
        WHERE id=${data.definitionId} AND org_id=${org} AND revision=${data.definitionRevision} FOR SHARE`)).rows[0]
      if(!def)fail(409,'Выбранная версия сценария недоступна')
      const saved=await tx.execute(sql`INSERT INTO editorial_process_batches(id,org_id,name,definition_id,definition_revision,selection,token_limit,created_by)
        VALUES(${data.id},${org},${data.name},${data.definitionId},${data.definitionRevision},${members}::jsonb,${data.tokenLimit},${actor.id})
        ON CONFLICT(id) DO NOTHING RETURNING id,revision`)
      if(!saved.rowCount)return replay()
      const rows=(await tx.execute(sql`SELECT id,title,body,planned_on::text AS day,revision,content FROM materials
        WHERE org_id=${org} AND id IN (SELECT (value->>'id')::uuid FROM jsonb_array_elements(${members}::jsonb))
        ORDER BY id FOR SHARE`)).rows
      const byId=new Map(rows.map(row=>[row.id,row]))
      for(const [position,member] of data.materials.entries()){
        let row=byId.get(member.id)
        if(member.kind==='event'){
          row=(await tx.execute(sql`SELECT e.id,e.title,e.description AS body,e.event_date::text AS day,e.revision,
            jsonb_build_object('facts',(SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY ordinal),'[]') FROM production_event_facts f WHERE f.event_id=e.id)) AS content
            FROM production_events e WHERE e.id=${member.id} AND e.org_id=${org} FOR SHARE OF e`)).rows[0]
        }else if(member.kind==='candidate'){
          row=(await tx.execute(sql`SELECT id,title,source_excerpt AS body,published_at::date::text AS day,research_revision AS revision,
            jsonb_build_object('sources',jsonb_build_array(jsonb_build_object('url',article_url,'excerpt',source_excerpt,'date',published_at::date))||research_sources) AS content
            FROM feed_candidates WHERE id=${member.id} AND org_id=${org} AND decision='pending' FOR SHARE`)).rows[0]
        }
        if(!row || member.revision!==row.revision)fail(409,'Материал изменился или недоступен. Обновите список.')
        const snapshot={...row.content,kind:member.kind||'material',id:row.id,title:row.title,body:row.body,date:row.day??'',organization:org,revision:row.revision}
        if(!(await tx.execute(sql`SELECT automation_for_channels('batches',${org},${JSON.stringify(snapshot.platforms||[])}::jsonb,${data.definitionId}::text) AS ok`)).rows[0].ok)
          fail(409,'Пакетная обработка выключена для выбранной площадки')
        const input=materialInput(snapshot)
        if(input.length>30000)fail(422,'Материал «'+row.title+'» превышает 30 000 знаков входных данных сценария')
        const state=advanceProcess(def.blueprint,{},input)
        await tx.execute(sql`INSERT INTO editorial_process_runs(id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,
          created_by,batch_id,batch_position,source_material_id,source_revision,source_snapshot)
          VALUES(${randomUUID()},${org},${data.definitionId},${data.definitionRevision},${JSON.stringify(def.blueprint)}::jsonb,
          ${input},${input},${JSON.stringify(state)}::jsonb,${actor.id},${data.id},${position},${member.kind?null:row.id},${row.revision},${JSON.stringify(snapshot)}::jsonb)`)
      }
      return saved.rows[0]
    })
  })

  app.post(base+'/:batch',async req=>{
    const actor=await user(req),org=req.params.id,id=uuid.parse(req.params.batch),data=command.parse(req.body)
    return db.transaction(async tx=>{
      await access(tx,org,actor,true)
      const batch=(await tx.execute(sql`SELECT revision,cancelled,paused,last_action FROM editorial_process_batches
        WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!batch)fail(404,'Пакет недоступен')
      if(batch.revision===data.revision+1 && batch.last_action===data.action)return {id,revision:batch.revision}
      if(batch.revision!==data.revision)fail(409,'Состояние пакета изменилось')
      if(batch.cancelled){
        if(data.action==='cancel')return {id,revision:batch.revision}
        fail(409,'Отменённый пакет нельзя возобновить')
      }
      if(data.action==='pause' || data.action==='resume'){
        const paused=data.action==='pause'
        if(batch.paused===paused)return {id,revision:batch.revision}
        const updated=await tx.execute(sql`UPDATE editorial_process_batches
          SET paused=${paused},revision=revision+1,last_action=${data.action} WHERE id=${id} RETURNING id,revision`)
        return updated.rows[0]
      }
      if(batch.paused && data.action==='retry')fail(409,'Сначала продолжите пакет')
      const runs=(await tx.execute(sql`SELECT id,state,input,blueprint FROM editorial_process_runs WHERE org_id=${org} AND batch_id=${id} ORDER BY id FOR UPDATE`)).rows
      let retried=false
      for(const run of runs){
        if(data.action==='cancel'){
          for(const [key,step] of Object.entries(run.state)){
            if(step.status==='running')run.state[key]={status:'queued',model:step.model,prompt:step.prompt,promptVersion:step.promptVersion}
          }
          await tx.execute(sql`UPDATE editorial_process_runs SET paused=true,revision=revision+1,state=${JSON.stringify(run.state)}::jsonb WHERE id=${run.id}`)
        }else{
          const failed=Object.keys(run.state).filter(key=>run.state[key].status==='failed' && !run.state[key].held)
          if(!failed.length)continue
          for(const key of failed)run.state[key]={status:'pending'}
          const state=advanceProcess(run.blueprint,run.state,run.input)
          await tx.execute(sql`UPDATE editorial_process_runs SET state=${JSON.stringify(state)}::jsonb,revision=revision+1 WHERE id=${run.id}`)
          retried=true
        }
      }
      if(data.action==='retry'&&!retried)fail(409,'В пакете нет этапов с ошибкой')
      const updated=await tx.execute(sql`UPDATE editorial_process_batches SET revision=revision+1,paused=false,cancelled=${data.action==='cancel'},last_action=${data.action}
        WHERE id=${id} RETURNING id,revision`)
      return updated.rows[0]
    })
  })
}
