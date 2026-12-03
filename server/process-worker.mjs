import {nativeStep} from './process-native.mjs'
import {randomUUID} from 'node:crypto'
import {advanceProcess} from '../src/process-graph.js'

const queue='editorial-process-models'
const leaseMs=5*60*1000
const retryLimitMs=60*60*1000
const maxOutput=30000

async function transaction(pool,operation){
  const client=await pool.connect()
  try{
    await client.query('BEGIN')
    const result=await operation(client)
    await client.query('COMMIT')
    return result
  }catch(error){
    await client.query('ROLLBACK')
    throw error
  }finally{client.release()}
}

async function currentControl(client){
  return (await client.query('SELECT paused,revision FROM process_worker_control WHERE singleton FOR SHARE')).rows[0]
}

async function authorized(client,run){
  const permission=await client.query(`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=$1 AND m.user_id=$2 AND m.role IN ('editor','admin','approver') AND NOT u.disabled FOR SHARE OF m,u`,[run.org_id,run.created_by])
  return permission.rowCount>0
}

function applyFailurePolicy(state,step){
  if(state.status!=='failed')return state
  if(step.onFailure==='skip')return {...state,status:'skipped'}
  if(step.onFailure==='continue')return {...state,status:'continued',result:state.error}
  return state
}

async function writeState(client,id,state){
  await client.query('UPDATE editorial_process_runs SET state=$2::jsonb,revision=revision+1 WHERE id=$1',[id,JSON.stringify(state)])
}

async function claim(pool){
  return transaction(pool,async client=>{
    const gate=await currentControl(client)
    if(!gate || gate.paused)return null
    const {rows:[run]}=await client.query(`SELECT r.*,step.key AS step_id,clock_timestamp() AS db_now
      FROM editorial_process_runs r CROSS JOIN LATERAL jsonb_each(r.state) step
      WHERE automation_for_channels('generation',r.org_id,r.source_snapshot->'platforms',r.definition_id::text) AND (r.batch_id IS NULL OR automation_for_channels('batches',r.org_id,r.source_snapshot->'platforms',r.definition_id::text)) AND NOT r.cancelled AND NOT r.paused AND (step.value->>'held') IS DISTINCT FROM 'true' AND NOT EXISTS (
        SELECT 1 FROM editorial_process_batches b WHERE b.id=r.batch_id AND (b.paused OR b.cancelled)
      ) AND (
        step.value->>'status'='queued'
        OR (step.value->>'status'='deferred' AND (step.value->>'retryAt')::timestamptz<=clock_timestamp())
        OR (step.value->>'status'='running' AND (
          (step.value->>'controlRevision')::int IS DISTINCT FROM $1 OR (step.value->>'leaseUntil')::timestamptz<=clock_timestamp()
        ))
      ) ORDER BY r.priority DESC,r.created_at,r.id,step.key LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,[gate.revision])
    if(!run)return null
    const stepId=run.step_id,previous=run.state[stepId]
    // A concurrent claimant can change the row after the lateral scan read its step.
    const claimable=previous && previous.held!==true && (
      previous.status==='queued' ||
      (previous.status==='deferred' && Date.parse(previous.retryAt)<=run.db_now.getTime()) ||
      (previous.status==='running' && (
        previous.controlRevision!==gate.revision || Date.parse(previous.leaseUntil)<=run.db_now.getTime()
      ))
    )
    if(!claimable)return {retryClaim:true}
    if(!await authorized(client,run)){
      run.state[stepId]={status:'failed',error:'Автор запуска больше не имеет прав на выполнение сценария'}
      await writeState(client,run.id,advanceProcess(run.blueprint,run.state,run.input))
      return {outcome:'failed'}
    }
    const definition=run.blueprint.steps.find(step=>step.id===stepId)
    if(definition.kind!=='model'){
      await client.query('SAVEPOINT native_operation')
      let outcome
      try{
        outcome=await nativeStep(client,run,definition,previous.prompt||'')
        if(outcome.status==='failed')await client.query('ROLLBACK TO SAVEPOINT native_operation')
      }catch(error){
        await client.query('ROLLBACK TO SAVEPOINT native_operation')
        if(!error.statusCode)throw error
        outcome={status:'failed',error:error.message}
      }
      await client.query('RELEASE SAVEPOINT native_operation')
      run.state[stepId]=applyFailurePolicy(outcome,definition)
      await writeState(client,run.id,advanceProcess(run.blueprint,run.state,run.input))
      return {outcome:run.state[stepId].status}
    }
    const token=randomUUID()
    const active={status:'running',prompt:previous.prompt,promptVersion:previous.promptVersion,model:previous.model,
      attempts:(previous.attempts??0)+1,leaseToken:token,controlRevision:gate.revision,leaseUntil:new Date(run.db_now.getTime()+leaseMs).toISOString()}
    run.state[stepId]=active
    await writeState(client,run.id,run.state)
    return {token,controlRevision:gate.revision,request:{org:run.org_id,actor:run.created_by,model:active.model,
      prompt:active.prompt,promptVersion:active.promptVersion,processTemplate:definition.template,...(run.source_material_id?{materialId:run.source_material_id}:{}),runId:run.id,stepId}}
  })
}

function outcome(response,active,now){
  const {attempts,model,promptVersion,prompt}=active
  if(response?.status===429 || response?.status===503){
    const delay=Math.min(retryLimitMs,60000*2**Math.min(10,attempts-1))
    const gatewayTime=response.retryAt instanceof Date ? response.retryAt.getTime() : Date.parse(response.retryAt)
    const retryTime=gatewayTime>now.getTime()?gatewayTime:now.getTime()+delay
    return {status:'deferred',attempts,promptVersion,model,prompt,retryAt:new Date(retryTime).toISOString(),
      error:response.status===429?'Исчерпана доступная квота':'Бесплатный маршрут временно недоступен'}
  }
  if(response?.status>=200 && response.status<300 && typeof response.text==='string' && response.text.trim() && response.text.length<=maxOutput){
    return {status:'done',attempts,promptVersion,model:response.model||model,result:response.text}
  }
  return {status:'failed',attempts,promptVersion,model,error:'ИИ-шаг завершился без допустимого результата'+
    (Number.isInteger(response?.status)?' (код '+response.status+')':'')}
}

async function complete(pool,job,response){
  return transaction(pool,async client=>{
    const gate=await currentControl(client)
    if(!gate || gate.paused || gate.revision!==job.controlRevision)return 'discarded'
    const {runId,stepId}=job.request
    const {rows:[run]}=await client.query('SELECT * FROM editorial_process_runs WHERE id=$1 FOR UPDATE',[runId])
    const active=run?.state[stepId]
    if(!run || run.paused || active?.status!=='running' || active.leaseToken!==job.token)return 'discarded'
    const now=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now
    if(new Date(active.leaseUntil)<=now)return 'discarded'
    run.state[stepId]=await authorized(client,run)?outcome(response,active,now):
      {status:'failed',error:'Автор запуска больше не имеет прав на выполнение сценария'}
    const definition=run.blueprint.steps.find(step=>step.id===stepId)
    if(run.state[stepId].status==='deferred' && definition.maxAttempts && active.attempts>=definition.maxAttempts){
      run.state[stepId]={...run.state[stepId],status:'failed',error:'Достигнут лимит попыток этапа'}
    }
    run.state[stepId]=applyFailurePolicy(run.state[stepId],definition)
    if(active.held)run.state[stepId].held=true
    await writeState(client,run.id,advanceProcess(run.blueprint,run.state,run.input))
    return run.state[stepId].status
  })
}

export async function runProcessPass(pool,execute,{maxSteps=12,concurrency=3}={}){
  const totals={done:0,deferred:0,failed:0,discarded:0}
  let remaining=maxSteps
  async function work(){
    while(remaining>0){
      remaining--
      const job=await claim(pool)
      if(!job)return
      if(job.retryClaim)continue
      if(job.outcome){totals[job.outcome]=(totals[job.outcome]||0)+1;continue}
      let response,timer
      try{
        response=await Promise.race([execute(job.request),new Promise(resolve=>{
          timer=setTimeout(()=>resolve({status:504}),leaseMs)
        })])
      }catch(error){response={status:error?.statusCode??error?.status}}
      finally{clearTimeout(timer)}
      const status=await complete(pool,job,response)
      totals[status]=(totals[status]||0)+1
    }
  }
  const workers=await Promise.allSettled(Array.from({length:Math.min(concurrency,maxSteps)},work))
  const failure=workers.find(result=>result.status==='rejected')
  if(failure)throw failure.reason
  return totals
}

export async function registerProcessWorker(boss,pool,execute){
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},()=>runProcessPass(pool,execute))
  await boss.schedule(queue,'* * * * *')
  await boss.send(queue,{},{singletonKey:'startup',singletonSeconds:60})
}
