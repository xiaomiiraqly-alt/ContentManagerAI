import {operationInstructions} from '../src/editor-prompts.js'
import {taskContext,contextLabels} from '../src/editorial-tasks.js'
import {collectEditorialSources} from './editorial-source-context.mjs'
import {verifyKnowledgeCitations} from './knowledge-citations.mjs'
import {readFile} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {productionContext} from './editorial-catalog.mjs'
import {externalMaterialAllowed,detectSensitivity,tagAiOperation} from './data-policy.mjs'
import {sql} from 'drizzle-orm'
import {listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute,recordFreeAiRateLimit} from './free-ai-providers.mjs'
import {requestFreeEditorial} from './free-ai-transport.mjs'
import {generateEditorialText,requestModel} from '../ai-server.js'

function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
export function aiInputHash(value){
  const canonical=JSON.stringify(value,(_key,entry)=>entry && typeof entry==='object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key=>[key,entry[key]])) : entry)
  return createHash('sha256').update(canonical).digest('hex')
}
const aiAdapterRevision=createHash('sha256').update(await readFile(new URL('../ai-server.js',import.meta.url))).update(await readFile(new URL('./free-ai-transport.mjs',import.meta.url))).update(await readFile(new URL('../src/editor-data.js',import.meta.url))).digest('hex')
export function monthlyAiLimit(org,env=process.env) {
    const limitSetting=env['EDITOR_AI_MONTHLY_TOKENS_'+org.toUpperCase()] ?? env.EDITOR_AI_MONTHLY_TOKENS
    const limit=limitSetting===undefined ? null : Number(limitSetting)
    if(limit!==null && (!/^\d+$/.test(limitSetting) || !Number.isSafeInteger(limit))) {
      fail(503,'Некорректная настройка бюджета ИИ')
    }
    return limit
}

export async function runEditorialAi(db,actor,input,{modelOverride='',processJob,previewPrompt,signal,env=process.env,transport=requestModel,providerTransport=requestFreeEditorial}={}){
  if(!(await db.execute(sql`SELECT automation_for_channels('generation',${input.organization},${JSON.stringify(input.channels||[])}::jsonb) AS allowed`)).rows[0]?.allowed)
    return {status:409,error:'Генерация отключена в центре автоматизации'}
  const picked=!previewPrompt && !input.allowExternal && ['generate','review','factcheck','science','legal'].includes(input.action)
    ? await collectEditorialSources(db,input,Math.min(input.sourceCapacity??4,8-(input.evidence?.length??0))) : []
  if(picked.length)input={...input,evidence:[...(input.evidence??[]),...picked.map(({date,excerpt,knowledgeRef})=>({date,excerpt,...(knowledgeRef?{knowledgeRef}:{})}))]}
  await verifyKnowledgeCitations(db,input.organization,input.evidence??[])
  const rule=(await db.execute(sql`SELECT revision,rule_text FROM ai_editorial_rules WHERE org_id=${input.organization} ORDER BY revision DESC LIMIT 1`)).rows[0]
  const routes=(await db.execute(sql`SELECT action,model,fallback FROM local_model_routes WHERE org_id=${input.organization}`)).rows
  const route=routes.find(row=>row.action===input.action)
  const chosen=modelOverride || route?.model
  const config={...env}
  if(route?.fallback) config.EDITOR_AI_FALLBACK_MODEL=String(route.fallback)
  if(chosen) config[input.action==='review'?'EDITOR_AI_REVIEW_MODEL':'EDITOR_AI_MODEL']=String(chosen)
  const prompt=input.action==='process-step'?null:previewPrompt??(await db.execute(sql`SELECT revision,instruction,required_context,result_sections,result_schema FROM editorial_prompt_versions
    WHERE org_id=${input.organization} AND action=${input.action} ORDER BY revision DESC LIMIT 1`)).rows[0]
  for(const key of prompt?.required_context??[]){
    const value=taskContext(input)[key]
    if(!value?.length)return {status:422,error:'Для этой версии промта требуется поле «'+contextLabels[key]+'».'}
  }
  const styleExamples=rule?.rule_text && ['generate','adapt','revise','review'].includes(input.action)
    ? (await db.execute(sql`SELECT DISTINCT ON (c.platform) c.platform,a.source_url AS url,
        left(a.original_text,600) AS excerpt,sp.rule_text AS rule
        FROM style_proposals sp JOIN publication_archive a ON a.id=sp.archive_id JOIN channels c ON c.id=a.channel_id
        WHERE c.org_id=${input.organization} AND c.platform IN (SELECT jsonb_array_elements_text(${JSON.stringify(input.channels)}::jsonb))
          AND sp.decision='approved' AND sp.rule_revision<=${rule.revision}
          AND strpos(chr(10)||${rule.rule_text}||chr(10),chr(10)||sp.rule_text||chr(10))>0
        ORDER BY c.platform,sp.decided_at DESC,sp.id DESC`)).rows : []
  const profileRules=await productionContext(db,input.organization,input.category,input.channels)
  const payload={...input,...(prompt?.result_schema?{resultSchema:prompt.result_schema}:{}),...(prompt?.result_sections?.length?{resultSections:prompt.result_sections}:{}),...(styleExamples.length?{styleExamples}:{}),editorialRules:[rule?.rule_text,profileRules].filter(Boolean).join('\n'),operationInstruction:prompt?.instruction??operationInstructions[input.action]}
  const revision=prompt?.draft?null:(prompt?.revision??0)
  const context=input.action==='process-step'?null:{
    promptRevision:revision,instruction:payload.operationInstruction,...(styleExamples.length?{styleExamples}:{}),rulesRevision:rule?.revision??0,rules:rule?.rule_text??''
  }
  const resultWithContext=(data,model)=>context?{...data,...(picked.length?{selectedSources:picked}:{}),editorialContext:{...context,model,action:input.action,org:input.organization}}:data
  // External routes accept only a package the editor explicitly classified as public.
  // Linked evidence, conflicts and internal editorial instructions stay on the local server.
  const publicInput=()=>!detectSensitivity([input.title,input.body,input.category].join('\n')).length && (!input.materialId || externalMaterialAllowed(db,input.organization,input.materialId))
  const sharePublic=input.allowExternal===true && await publicInput() && !processJob && !payload.materialContext && !payload.evidence?.length &&
    !payload.sourceConflict && !payload.editorialRules.trim() && (!prompt || prompt.instruction===operationInstructions[input.action])
  const registry=await listFreeAiRoutes(db,{org:input.organization,actor:actor.id,operation:input.action,model:modelOverride||undefined,channels:input.channels,env})
  function keyFor(payload,config,provider){
    return aiInputHash([aiAdapterRevision,rule?.revision,revision,config.EDITOR_AI_BASE_URL,config.EDITOR_AI_MODEL,payload,
      ...(provider?[provider.id,provider.revision]:[])])
  }
  async function attempt(payload,config,provider){
    const cacheKey=keyFor(payload,config,provider)
    const cached=await db.execute(sql`SELECT result FROM ai_result_cache WHERE org_id=${input.organization}
      AND actor_id=${actor.id} AND cache_key=${cacheKey}`)
    if(cached.rowCount) return {status:200,data:resultWithContext(cached.rows[0].result,config.EDITOR_AI_MODEL),model:config.EDITOR_AI_MODEL}
    const id=randomUUID()

    const reserve=config.EDITOR_AI_MODEL ? Buffer.byteLength(JSON.stringify(payload),'utf8')+4096 : 0
    const reservation=await db.transaction(async tx=>{
      await tagAiOperation(tx,payload,sharePublic)
      const settings=await tx.execute(sql`SELECT ai_token_limit FROM organizations WHERE id=${input.organization} FOR UPDATE`)
      if(processJob){
        const batch=(await tx.execute(sql`SELECT b.id,b.cancelled,b.token_limit FROM editorial_process_runs r
          JOIN editorial_process_batches b ON b.id=r.batch_id AND b.org_id=r.org_id
          WHERE r.id=${processJob.runId} AND r.org_id=${input.organization} FOR UPDATE OF b`)).rows[0]
        if(batch?.cancelled)fail(409,'Пакет отменён')
        if(batch?.token_limit!=null && reserve>0){
          const usage=(await tx.execute(sql`SELECT coalesce(sum(coalesce(a.tokens,a.reserved_tokens)),0) AS used
            FROM ai_operations a JOIN editorial_process_runs r ON r.id=a.process_run_id WHERE r.batch_id=${batch.id}`)).rows[0]
          if(Number(usage.used)+reserve>Number(batch.token_limit))fail(429,'Оставшегося лимита пакета недостаточно для запроса')
        }
      }
      const configured=settings.rows[0].ai_token_limit
      const limit=configured==null?monthlyAiLimit(input.organization,env):Number(configured)
      if(limit!==null && reserve>0) {
        const usage=await tx.execute(sql`SELECT COALESCE(SUM(COALESCE(tokens,reserved_tokens)),0) AS used
          FROM ai_operations WHERE org_id=${input.organization}
          AND started_at >= date_trunc('month',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow'`)
        if(Number(usage.rows[0].used)+reserve>limit) fail(429,'Оставшегося месячного лимита ИИ недостаточно для запроса.')
      }
      if(provider && !provider.local){
        const guard=await tx.execute(sql`SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL FOR SHARE`)
        if(!guard.rowCount)return {ok:false,reason:'policy'}
      }
      const reserved=provider?await reserveFreeAiRoute(tx,{org:input.organization,actor:actor.id,operation:input.action,
        id:provider.id,revision:provider.revision,model:provider.model,tokens:reserve,channels:input.channels,env}):null
      if(reserved && !reserved.ok)return reserved
      await tx.execute(sql`INSERT INTO ai_operations(id,org_id,actor_id,action,model,reserved_tokens,rules_revision,prompt_revision)
        VALUES(${id},${input.organization},${actor.id},${input.action},${config.EDITOR_AI_MODEL || null},${reserve},${rule?.revision ?? null},${input.action==='process-step'?null:revision})`)
      if(processJob)await tx.execute(sql`UPDATE ai_operations SET process_run_id=${processJob.runId},process_step_id=${processJob.stepId} WHERE id=${id}`)
      return reserved
    })
    if(reservation && !reservation.ok){
      if(reservation.reason==='quota')return {status:429,retryable:true,retryAt:reservation.retryAt,error:'Бесплатная квота исчерпана'}
      return {status:503,retryable:true,error:'Бесплатный маршрут недоступен для этой операции'}
    }
    let attempt
    if(reservation&&!reservation.route.local&&!(await publicInput())){await finishFreeAiRoute(db,reservation);return {status:403,error:'Передача ограничена классом материала.'}}
    try{attempt=reservation?await providerTransport(payload,reservation.route,{signal}):await transport(payload,config,{signal})}
    finally{if(reservation)await finishFreeAiRoute(db,reservation,attempt?.tokens,attempt?.limits,attempt?.reportedUsd)}
    if(provider && attempt.status===429)attempt.retryAt=await recordFreeAiRateLimit(db,{org:input.organization,id:provider.id,revision:provider.revision,retryAfterSeconds:attempt.retryAfterSeconds})
    await db.execute(sql`UPDATE ai_operations SET response_status=${attempt.status},tokens=${attempt.tokens ?? null},reserved_tokens=CASE WHEN ${attempt.status}::integer=503 OR ${Boolean(attempt.retryable)} THEN 0 ELSE reserved_tokens END,finished_at=now() WHERE id=${id}`)
    if(attempt.status===200 && attempt.data) {
      await db.transaction(async tx=>{
        await tagAiOperation(tx,payload,sharePublic)
        await tx.execute(sql`INSERT INTO ai_result_cache(org_id,actor_id,cache_key,result)
        VALUES(${input.organization},${actor.id},${cacheKey},${JSON.stringify(attempt.data)}::jsonb) ON CONFLICT DO NOTHING`)
      })
    }
    return {...attempt,...(attempt.data?{data:resultWithContext(attempt.data,config.EDITOR_AI_MODEL)}:{}),model:config.EDITOR_AI_MODEL}
  }
  if(registry.operationConfigured){
    const writerModels=new Set([env.EDITOR_AI_MODEL,env.EDITOR_AI_FALLBACK_MODEL,
      ...routes.filter(row=>row.action!=='review').flatMap(row=>[row.model,row.fallback])].filter(Boolean).map(name=>name.toLowerCase()))
    const candidates=registry.routes.filter(candidate=>(candidate.local || sharePublic) &&
      (input.action!=='review' || !writerModels.has(candidate.model.toLowerCase())))
    const choices=candidates.map(provider=>{
      const settings={...config,EDITOR_AI_BASE_URL:provider.baseUrl,EDITOR_AI_MODEL:provider.model}
      return {provider,settings,key:keyFor(payload,settings,provider)}
    })
    if(choices.length>1){
      const cached=await db.execute(sql`SELECT cache_key,result FROM ai_result_cache WHERE org_id=${input.organization}
        AND actor_id=${actor.id} AND cache_key IN (SELECT jsonb_array_elements_text(${JSON.stringify(choices.map(c=>c.key))}::jsonb))`)
      const matches=new Map(cached.rows.map(row=>[row.cache_key,row.result]))
      const hit=choices.find(choice=>matches.has(choice.key))
      if(hit)return {status:200,data:resultWithContext(matches.get(hit.key),hit.provider.model),model:hit.provider.model}
    }
    let retry=null, earliest=Infinity
    for(const {provider,settings} of choices){
      const result=await attempt(payload,settings,provider)
      if(result.status===200 || (!result.retryable && ![429,503].includes(result.status)))return result
      retry=result
      earliest=Math.min(earliest,result.retryAt?new Date(result.retryAt).getTime():Date.now()+60000)
    }
    if(retry)return {...retry,defer:true,retryAt:new Date(earliest)}
    if(registry.routes.length && !registry.routes.some(row=>row.local) && !sharePublic)return {status:403,error:'Для этого пакета разрешена только локальная обработка. Подключите локальную модель.'}
    return {status:503,error:'Для операции нет разрешённой бесплатной модели.'}
  }
  if(input.action==='review' && routes.some(row=>row.action!=='review' && [row.model,row.fallback].includes(config.EDITOR_AI_REVIEW_MODEL)))
    return {status:503,error:'Выберите отдельную модель рецензента'}
  return generateEditorialText(payload,config,attempt)
}

export function processModelExecutor(db,options={}){
  return async ({org,actor,model,prompt,promptVersion,processTemplate,materialId,runId,stepId})=>{
    const permission=await db.execute(sql`SELECT 1 FROM memberships m JOIN users u ON m.user_id=u.id
      WHERE m.user_id=${actor} AND m.org_id=${org} AND m.role IN ('editor','approver','admin') AND NOT u.disabled`)
    if(!permission.rowCount)return {status:403,error:'У автора запуска больше нет прав на исполнение'}
    try{
      const answer=await runEditorialAi(db,{id:actor},{organization:org,action:'process-step',title:'Производственный сценарий',
        category:'',body:prompt,promptVersion,processTemplate,...(materialId?{materialId}:{}),channels:[]},{...options,modelOverride:model,processJob:runId&&stepId?{runId,stepId}:undefined})
      return {status:answer.retryable && answer.status!==429?503:answer.status,retryAt:answer.retryAt,text:answer.data?.text,error:answer.error,model:answer.model}
    }catch(error){
      if(error.statusCode)return {status:error.statusCode,error:error.message}
      throw error
    }
  }
}
