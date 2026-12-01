import {randomUUID} from 'node:crypto'
import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {createInteragencyOffer} from './interagency-transfers.mjs'

const settings=z.object({revision:z.number().int().nonnegative(),enabled:z.boolean(),
  mode:z.enum(['exact','adapt','independent']),intervalMinutes:z.number().int().min(0).max(43200),instructions:z.string().trim().max(4000),
  allowedRubrics:z.array(z.string().trim().min(1).max(120)).min(1).max(50),platforms:z.array(z.string().min(1).max(64)).min(1).max(16)})
function failure(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
async function membership(tx,org,id){
  return (await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND m.user_id=${id} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]?.role
}
export async function offerApproved(tx,org,target,manual=false){
  const summary={offered:0,skipped:0}
  const rule=(await tx.execute(sql`SELECT * FROM interagency_rules WHERE source_org=${org} AND target_org=${target} FOR UPDATE`)).rows[0]
  if(!rule?.enabled){if(manual)failure(409,'Включите правило передачи');return summary}
  const gate=(await tx.execute(sql`SELECT paused FROM process_worker_control WHERE singleton FOR SHARE`)).rows[0]
  if(gate?.paused!==false || await membership(tx,org,rule.owner_id)!=='admin'){
    if(manual)failure(409,'Проверьте общую паузу и права владельца правила')
    return summary
  }
  const options=rule.settings
  const rows=(await tx.execute(sql`SELECT m.id,m.revision,a.snapshot->>'title' AS title FROM materials m
    JOIN material_approvals a ON a.material_id=m.id AND a.revision=m.revision
    WHERE m.org_id=${org} AND m.content->>'status' IN ('ready','published') AND a.approved_at>=(SELECT enabled_since FROM interagency_rules WHERE id=${rule.id})
    AND (${JSON.stringify(options.allowedRubrics)}::jsonb ? (a.snapshot->>'tag'))
    AND NOT EXISTS(SELECT 1 FROM interagency_transfers t WHERE t.target_material_id=m.id AND t.source_org=${target})
    AND NOT EXISTS(SELECT 1 FROM interagency_rule_history h WHERE h.rule_id=${rule.id} AND h.material_id=m.id AND h.source_revision=m.revision)
    ORDER BY a.approved_at,m.id LIMIT 30`)).rows
  for(const row of rows){
    let outcome='offered',detail='Создано внутреннее предложение'
    const prior=(await tx.execute(sql`SELECT 1 FROM interagency_transfers WHERE source_material_id=${row.id} AND source_revision=${row.revision} AND target_org=${target}`)).rowCount
    if(prior){outcome='skipped';detail='Версия уже предложена получателю'}
    else{
      try{
        await tx.transaction(inner=>createInteragencyOffer(inner,{id:rule.owner_id},org,{...options,id:randomUUID(),targetOrg:target,materialId:row.id,sourceRevision:row.revision},failure))
      }catch(error){
        if(![409,422].includes(error.statusCode))throw error
        outcome='skipped';detail=error.message
      }
    }
    await tx.execute(sql`INSERT INTO interagency_rule_history(rule_id,material_id,source_revision,title,outcome,detail)
      VALUES(${rule.id},${row.id},${row.revision},${row.title},${outcome},${detail})`)
    summary[outcome]++
  }
  return summary
}
export function registerTransferRules(app,db,user,fail){
  const base='/api/organizations/:id/transfer-rules'
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      const role=await membership(tx,org,actor.id)
      if(!role)fail(403,'Нет доступа к учреждению')
      const records=(await tx.execute(sql`SELECT id,target_org AS "targetOrg",enabled,settings,revision FROM interagency_rules WHERE source_org=${org} ORDER BY target_org`)).rows
      const attempts=(await tx.execute(sql`SELECT h.title,h.outcome,h.detail,h.created_at AS "createdAt" FROM interagency_rule_history h
        JOIN interagency_rules r ON r.id=h.rule_id WHERE r.source_org=${org} ORDER BY h.created_at DESC,h.material_id LIMIT 30`)).rows
      return {rules:records.map(({settings,...row})=>({...row,...settings})),attempts,editable:role==='admin'}
    })
  })
  app.put(base+'/:target',async req=>{
    const actor=await user(req),org=req.params.id,target=req.params.target
    const {enabled,revision,...options}=settings.parse(req.body)
    return db.transaction(async tx=>{
      if(await membership(tx,org,actor.id)!=='admin')fail(403,'Требуются права администратора учреждения')
      if(org===target)fail(422,'Выберите другое учреждение')
      const channels=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${target}`)).rows.map(row=>row.platform)
      if(options.platforms.some(key=>!channels.includes(key)) || new Set(options.platforms).size!==options.platforms.length ||
        new Set(options.allowedRubrics).size!==options.allowedRubrics.length)fail(422,'Проверьте площадки и рубрики правила')
      const encoded=JSON.stringify(options)
      const result=revision?await tx.execute(sql`UPDATE interagency_rules SET enabled=${enabled},enabled_since=CASE WHEN NOT enabled AND ${enabled} THEN now() ELSE enabled_since END,
        settings=${encoded}::jsonb,owner_id=${actor.id},revision=revision+1 WHERE source_org=${org} AND target_org=${target} AND revision=${revision} RETURNING revision`):
        await tx.execute(sql`INSERT INTO interagency_rules(id,source_org,target_org,owner_id,enabled,settings) VALUES(${randomUUID()},${org},${target},${actor.id},${enabled},${encoded}::jsonb)
        ON CONFLICT DO NOTHING RETURNING revision`)
      if(!result.rowCount)fail(409,'Правило изменилось. Обновите список.')
      return result.rows[0]
    })
  })
  app.post(base+'/:target/run',async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      if(await membership(tx,req.params.id,actor.id)!=='admin')fail(403,'Требуются права администратора учреждения')
      return offerApproved(tx,req.params.id,req.params.target,true)
    })
  })
}
export async function registerTransferRuleWorker(boss,pool){
  const queue='interagency-offers',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    const rules=(await db.execute(sql`SELECT source_org,target_org FROM interagency_rules WHERE enabled ORDER BY source_org,target_org`)).rows
    for(const rule of rules)await db.transaction(tx=>offerApproved(tx,rule.source_org,rule.target_org))
  })
  await boss.schedule(queue,'*/5 * * * *')
}
