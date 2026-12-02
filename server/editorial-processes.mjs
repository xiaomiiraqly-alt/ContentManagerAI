import {z} from 'zod'
import {sql} from 'drizzle-orm'
import {advanceProcess,validateProcess} from '../src/process-graph.js'

const uuid=z.uuid(),revision=z.number().int().positive()
export function registerEditorialProcesses(app,db,user,fail){
  const base='/api/organizations/:id/processes'
  async function access(tx,req,actor,write){
    const row=(await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${req.params.id} AND user_id=${actor.id} FOR SHARE`)).rows[0]
    if(!row || (write&&!['editor','approver','admin'].includes(row.role)))fail(403,'Недостаточно прав для сценариев')
    return row.role
  }
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await access(tx,req,actor,false)
      const {before,watch}=req.query
      let filter=sql``
      if(before!==undefined){
        if(typeof before!=='string'||before.length>80||watch!==undefined)fail(422,'Неверный курсор истории')
        const pair=z.tuple([z.iso.datetime({precision:6}),uuid]).safeParse(before.split(','))
        if(!pair.success)fail(422,'Неверный курсор истории')
        const [date,id]=pair.data
        filter=sql`AND (r.created_at<${date}::timestamptz OR (r.created_at=${date}::timestamptz AND r.id>${id}::uuid))`
      }
      if(watch!==undefined){
        const ids=z.array(uuid).min(1).max(50).safeParse(typeof watch==='string'?watch.split(','):null)
        if(!ids.success)fail(422,'Неверный список запусков')
        filter=sql`AND r.id IN (${sql.join(ids.data.map(id=>sql`${id}::uuid`),sql`,`)})`
      }
      const runs=(await tx.execute(sql`SELECT id,definition_id,definition_revision,blueprint,input,state,paused,revision,
        to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        (SELECT jsonb_agg(j ORDER BY j.id DESC) FROM (SELECT id,step,state,happened_at FROM process_step_events WHERE run_id=r.id ORDER BY id DESC LIMIT 200) j) AS journal,
        (SELECT jsonb_agg(op ORDER BY op.started_at DESC) FROM (SELECT id,process_step_id,started_at,model,tokens,response_status FROM ai_operations WHERE process_run_id=r.id AND org_id=r.org_id ORDER BY started_at DESC LIMIT 200) op) AS usage,
        coalesce((SELECT jsonb_agg(jsonb_build_object('revision',h.revision,'input',h.input,'steps',h.steps,'changed_at',h.changed_at) ORDER BY h.revision DESC)
          FROM editorial_process_input_history h WHERE h.run_id=r.id),'[]'::jsonb) AS revisions FROM editorial_process_runs r
        WHERE org_id=${org} ${filter} ORDER BY r.created_at DESC,r.id LIMIT 51`)).rows
      if(watch!==undefined)return {runs}
      const last=runs[49]
      const nextCursor=runs.length>50?last.created_at+','+last.id:null
      const page={runs:runs.slice(0,50),nextCursor}
      if(before!==undefined)return page
      const definitions=(await tx.execute(sql`SELECT id,revision,blueprint FROM editorial_processes WHERE org_id=${org} ORDER BY updated_at DESC,id`)).rows
      return {...page,definitions}
    })
  })
  app.post(base,async req=>{
    const actor=await user(req),org=req.params.id
    const input=z.object({id:uuid,revision:z.number().int().nonnegative(),blueprint:z.unknown()}).parse(req.body)
    const error=validateProcess(input.blueprint)
    if(error)fail(422,error)
    return db.transaction(async tx=>{
      const role=await access(tx,req,actor,true)
      if(input.blueprint.trigger==='calendar' && role!=='admin')fail(403,'Для запуска по календарю требуются права администратора')
      const body=JSON.stringify(input.blueprint)
      const saved=input.revision===0?await tx.execute(sql`INSERT INTO editorial_processes(id,org_id,blueprint) VALUES(${input.id},${org},${body}::jsonb)
        ON CONFLICT DO NOTHING RETURNING revision`):await tx.execute(sql`UPDATE editorial_processes SET blueprint=${body}::jsonb,revision=revision+1,updated_at=now()
        WHERE org_id=${org} AND id=${input.id} AND revision=${input.revision} RETURNING revision`)
      if(!saved.rowCount){
        const same=(await tx.execute(sql`SELECT revision FROM editorial_processes WHERE org_id=${org} AND id=${input.id} AND blueprint=${body}::jsonb`)).rows[0]
        if(same)return {id:input.id,revision:same.revision}
        fail(409,'Сценарий изменён. Обновите список.')
      }
      await tx.execute(sql`UPDATE editorial_processes SET trigger_owner=${input.blueprint.trigger==='calendar'?actor.id:null} WHERE id=${input.id}`)
      return {id:input.id,revision:saved.rows[0].revision}
    })
  })
  app.post(base+'/runs',async req=>{
    const actor=await user(req),org=req.params.id
    const input=z.object({id:uuid,definitionId:uuid,revision,input:z.string().max(8000)}).parse(req.body)
    return db.transaction(async tx=>{
      await access(tx,req,actor,true)
      const previous=async()=>(await tx.execute(sql`SELECT id FROM editorial_process_runs WHERE org_id=${org} AND id=${input.id}
        AND definition_id=${input.definitionId} AND definition_revision=${input.revision} AND initial_input=${input.input} AND created_by=${actor.id}`)).rows[0]
      const existing=await previous()
      if(existing)return existing
      const def=(await tx.execute(sql`SELECT blueprint FROM editorial_processes WHERE id=${input.definitionId} AND org_id=${org} AND revision=${input.revision} FOR SHARE`)).rows[0]
      if(!def)fail(409,'Выбранная версия сценария недоступна')
      const state=advanceProcess(def.blueprint,{},input.input)
      const saved=await tx.execute(sql`INSERT INTO editorial_process_runs(id,org_id,definition_id,definition_revision,blueprint,initial_input,input,state,created_by)
        VALUES(${input.id},${org},${input.definitionId},${input.revision},${JSON.stringify(def.blueprint)}::jsonb,${input.input},${input.input},${JSON.stringify(state)}::jsonb,${actor.id})
        ON CONFLICT DO NOTHING RETURNING id`)
      const result=saved.rows[0]??await previous()
      if(!result)fail(409,'Идентификатор запуска уже используется')
      return result
    })
  })
  app.post(base+'/runs/:run',async req=>{
    const actor=await user(req),org=req.params.id,id=uuid.parse(req.params.run)
    const action=z.object({revision,action:z.enum(['approve','retry','pause','resume','hold-step','release-step','change-input']),input:z.string().max(8000).optional(),step:z.string().max(80).optional(),result:z.string().max(8000).optional()}).parse(req.body)
    return db.transaction(async tx=>{
      const role=await access(tx,req,actor,true)
      const run=(await tx.execute(sql`SELECT * FROM editorial_process_runs WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!run)fail(404,'Запуск недоступен')
      if(run.cancelled)fail(409,'Сценарий отменён. Для повтора откройте очередь работ')
      if(run.batch_id){
        const batch=(await tx.execute(sql`SELECT cancelled,paused FROM editorial_process_batches WHERE id=${run.batch_id}`)).rows[0]
        if(!batch || batch.cancelled)fail(409,'Пакет отменён')
        if(batch.paused)fail(409,'Сначала продолжите пакет')
      }
      if(run.revision!==action.revision)fail(409,'Состояние запуска изменилось')
      let state=run.state,paused=run.paused
      if(action.action==='pause'){
        paused=true
        for(const [key,step] of Object.entries(state)){
          if(step.status==='running')state[key]={...step,status:'queued',leaseToken:null}
        }
      }
      else if(action.action==='resume')paused=false
      else if(action.action==='change-input'){
        if(action.input===undefined)fail(422,'Введите новые исходные данные')
        if(action.input===run.input)return {id,revision:run.revision}
        const affected=new Set(run.blueprint.steps.filter(step=>step.kind==='input'||/{{\s*input\s*}}/.test(step.template)).map(step=>step.id))
        let size
        do{
          size=affected.size
          for(const step of run.blueprint.steps)if(step.needs.some(dep=>affected.has(dep)))affected.add(step.id)
        }while(affected.size!==size)
        const replaced={}
        for(const key of affected){
          if(state[key])replaced[key]=state[key]
          state[key]=state[key]?.held?{status:'pending',held:true}:{status:'pending'}
        }
        await tx.execute(sql`INSERT INTO editorial_process_input_history(run_id,revision,input,steps,changed_by)
          VALUES(${id},${run.revision},${run.input},${JSON.stringify(replaced)}::jsonb,${actor.id})`)
        run.input=action.input
      }else{
        const step=run.blueprint.steps.find(step=>step.id===action.step)
        if(paused||!step)fail(409,'Этап недоступен')
        const previous=state[step.id]
        if(action.action==='hold-step'){
          if(['done','skipped'].includes(previous.status))fail(409,'Этап уже завершён')
          previous.held=true
        }else if(action.action==='release-step'){
          if(!previous.held)fail(409,'Этап уже выполняется без паузы')
          delete previous.held
        }else if(previous.held)fail(409,'Сначала продолжите ветвь')
        else if(action.action==='approve'){
          if(!['approver','admin'].includes(role))fail(403,'Нужны права согласования')
          if(step.kind!=='approval'||previous?.status!=='waiting'||!action.result?.trim())fail(409,'Этап не готов к подтверждению')
          let approvedMaterialRevision=null
          if(run.blueprint.steps.some(s=>s.kind==='delivery' && s.needs.includes(step.id))){
            const approved=(await tx.execute(sql`SELECT m.revision FROM materials m JOIN material_approvals h ON h.material_id=m.id AND h.revision=m.revision
              WHERE m.id=${run.source_material_id} AND m.org_id=${org} AND m.content->>'status'='ready' FOR SHARE OF m,h`)).rows[0]
            if(!approved)fail(409,'Сначала согласуйте текущую версию материала в карточке')
            approvedMaterialRevision=approved.revision
          }
          state[step.id]={status:'done',result:action.result,approvedBy:actor.id,approvedAt:new Date().toISOString(),approvedMaterialRevision}
        }else{
          if(previous?.status!=='failed')fail(409,'Повтор доступен для этапа с ошибкой')
          state[step.id]={status:'pending'}
        }
      }
      if(!paused)state=advanceProcess(run.blueprint,state,run.input)
      const saved=await tx.execute(sql`UPDATE editorial_process_runs SET state=${JSON.stringify(state)}::jsonb,input=${run.input},paused=${paused},revision=revision+1
        WHERE id=${id} RETURNING revision`)
      return {id,revision:saved.rows[0].revision}
    })
  })
}
