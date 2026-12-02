import {sql} from 'drizzle-orm'
import {advanceProcess} from '../src/process-graph.js'

export async function controlFeed(tx,{org,id,actor,action,priority},fail){
  const source=(await tx.execute(sql`SELECT * FROM feed_sources WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
  if(!source)fail(404,'Источник недоступен')
  const lease=action==='priority'?source.poll_lease:null
  const hold=action==='priority'?source.on_hold:['pause','cancel'].includes(action)
  const state={pause:'paused',resume:'queued',retry:'queued',cancel:'cancelled',priority:source.poll_state}[action]
  await tx.execute(sql`UPDATE feed_sources SET priority=${priority??source.priority},on_hold=${hold},poll_requested=${['retry','resume'].includes(action)||(!['cancel'].includes(action)&&source.poll_requested)},
    poll_actor=${actor.id},next_poll_at=CASE WHEN ${action} IN ('retry','resume') THEN now() ELSE next_poll_at END,poll_lease=${lease},
    poll_state=${state},revision=revision+1 WHERE id=${id}`)
  return {state}
}

export async function controlProcess(tx,{org,id,action,priority},fail){
  const run=(await tx.execute(sql`SELECT * FROM editorial_process_runs WHERE org_id=${org} AND id=${id} FOR UPDATE`)).rows[0]
  if(!run)fail(404,'Сценарий недоступен')
  if(run.batch_id && (await tx.execute(sql`SELECT 1 FROM editorial_process_batches WHERE id=${run.batch_id} AND (paused OR cancelled)`)).rowCount)fail(409,'Сначала проверьте состояние пакета')
  if(run.cancelled && !['retry','cancel'].includes(action))fail(409,'Сценарий отменён')
  let {state,paused,cancelled}=run
  if(action==='retry'){
    if(!cancelled && !Object.values(state).some(s=>s.status==='failed'))fail(409,'Нет шагов для повтора')
    for(const [key,step] of Object.entries(state))if(step.status==='failed')state[key]={status:'pending'}
    paused=false;cancelled=false;state=advanceProcess(run.blueprint,state,run.input)
  }else if(['pause','cancel','resume'].includes(action)){
    paused=action!=='resume';cancelled=action==='cancel'
    if(paused)for(const step of Object.values(state))if(step.status==='running'){step.status='queued';delete step.leaseToken}
  }
  await tx.execute(sql`UPDATE editorial_process_runs SET paused=${paused},cancelled=${cancelled},priority=${priority??run.priority},
    state=${JSON.stringify(state)}::jsonb,revision=revision+1 WHERE id=${id}`)
  return {ok:true}
}
