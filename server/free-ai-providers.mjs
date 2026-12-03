import {inspectFreeModels} from './free-ai-transport.mjs'
import {createHash,randomUUID} from 'node:crypto'
import {readManagedSecret} from './managed-secrets.mjs'
import {decryptConnection,encryptConnection} from './connection-encryption.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

import {channelSelection} from './ai-channel-routes.mjs'
import {requireOrganizationOwner,requireWorkspaceOwner} from './owner-access.mjs'

const kinds=['openai-compatible','groq','zai','openrouter','gemini','cloudflare','ollama','llama.cpp','searxng','tavily','exa','comfyui','local-cli']
const localKinds=new Set(['ollama','llama.cpp','searxng','comfyui','local-cli'])
const searchKinds=new Set(['searxng','tavily','exa'])
const imageSearchKinds=new Set(['searxng','tavily'])
const uuid=z.uuid().transform(id=>id.toLowerCase())
const operation=z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const routeSchema=z.strictObject({operation,model:z.string().trim().min(1).max(200),priority:z.number().int().min(0).max(10000),
  allowExternal:z.boolean(),freeConfirmed:z.boolean()})
const controlFields={
  temperature:z.number().min(0).max(2).optional(),contextTokens:z.number().int().min(128).max(2000000).optional(),
  outputTokens:z.number().int().positive().max(131072).optional(),concurrency:z.number().int().positive().max(1000).optional(),
  requestsMinute:z.number().int().nonnegative().optional(),requestsDay:z.number().int().nonnegative().optional(),
  tokensMinute:z.number().int().nonnegative().optional(),tokensDay:z.number().int().nonnegative().optional()
}
const validContext=v=>!v.outputTokens || !v.contextTokens || v.outputTokens<v.contextTokens
const modelControls=z.strictObject(controlFields).refine(validContext)
const modelOptions=z.strictObject({...controlFields,quotaAccount:z.string().trim().max(80).optional(),
  tariffSource:z.url({protocol:/^https$/}).max(2048).optional(),checkedOn:z.iso.date().optional(),
  remainingUsd:z.number().nonnegative().finite().optional(),
  byModel:z.record(z.string().trim().min(1).max(200),modelControls).optional()
}).refine(v=>validContext(v)&&Object.entries(v.byModel||{}).length<=100&&Object.values(v.byModel||{}).every(m=>validContext({...v,...m})))
const providerSchema=z.strictObject({revision:z.number().int().min(0),name:z.string().trim().min(1).max(160),kind:z.enum(kinds),
  baseUrl:z.string().trim().min(1).max(2048),local:z.boolean(),enabled:z.boolean(),freeConfirmed:z.boolean(),
  keyAlias:z.string().regex(/^(?:[A-Z][A-Z0-9_]{0,39})?$/).default(''),
  modelOptions:modelOptions.optional(),requestLimit:z.number().int().min(0).max(1000000000),windowSeconds:z.number().int().min(1).max(31536000),routes:z.array(routeSchema).max(100),
  apiAccess:z.strictObject({origin:z.string().max(2048),key:z.string().trim().min(1).max(4096).optional()}).optional(),
  disconnectApi:z.literal(true).optional()})

function reject(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
const mark=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32).toUpperCase()
function safeOrigin(value){
  if(typeof value!=='string' || !value.trim())return ''
  try{
    const url=new URL(value.trim())
    return url.origin===value.trim().replace(/\/$/,'') && !url.search && !url.hash ? url.origin:''
  }catch{return ''}
}

function privateEndpoint(url,kind,env){
  const host=url.hostname.toLowerCase()
  if(host==='127.0.0.1'||host==='[::1]')return true
  if(kind!=='searxng'){
    const allowed=String(env.AI_GATEWAY_LOCAL_MODEL_ORIGINS??'').split(/[\s,]+/).map(safeOrigin)
    return ['llama.cpp','ollama','comfyui'].includes(kind) && allowed.includes(url.origin)
  }
  if(host==='localhost'||/^127\.\d+\.\d+\.\d+$/.test(host))return true
  const allowed=String(env.AI_GATEWAY_LOCAL_ORIGINS??'').split(/[\s,]+/).map(safeOrigin)
  return allowed.includes(url.origin)
}

function cleanUrl(input){
  let url
  try{url=new URL(input.baseUrl)}catch{reject(422,'Введите полный адрес API')}
  if(url.username||url.password||url.search||url.hash||!['https:','http:'].includes(url.protocol))reject(422,'Адрес API должен быть без ключей, паролей, query и фрагмента')
  if(!input.local && url.protocol!=='https:')reject(422,'Внешний API требует HTTPS')
  if(input.local && (!localKinds.has(input.kind)||input.keyAlias))reject(422,'Для локального маршрута выберите локальный обработчик без внешнего ключа')
  if(!input.local && ['ollama','llama.cpp','local-cli','comfyui'].includes(input.kind))reject(422,'Укажите локальное подключение модели')
  return url.href.replace(/\/+$/,'')
}

function bindings(provider,env){
  const originRef='AI_GATEWAY_ORIGIN_'+mark([provider.org_id,provider.id])
  const keyRef=provider.key_alias ? 'AI_GATEWAY_KEY_'+mark([provider.org_id,provider.id,provider.kind,provider.base_url])+'_'+provider.key_alias : ''
  const origin=new URL(provider.base_url).origin
  const access=provider.api_access
  const allowedOrigin=access?safeOrigin(access.origin):safeOrigin(env[originRef])
  return {originRef,keyRef,allowedOrigin,originApproved:allowedOrigin===origin,
    keyConfigured:access?.off?false:Boolean(access?.encrypted || (keyRef && readManagedSecret(env,keyRef)?.trim()))}
}

function connectionBinding(provider){
  return JSON.stringify(['provider',provider.org_id,provider.id,provider.kind,provider.base_url,provider.key_alias])
}

function providerKey(provider,binding,env){
  if(provider.local || provider.api_access?.off)return ''
  if(provider.api_access?.encrypted)return decryptConnection(env,connectionBinding(provider),provider.api_access.encrypted)
  return binding.keyRef?readManagedSecret(env,binding.keyRef):''
}

async function member(tx,org,actor){
  const row=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND u.id=${actor} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
  if(!row || !['editor','admin','approver'].includes(row.role))reject(403,'Недостаточно прав для ИИ-маршрута')
}

async function usage(tx,provider){
  const data=(await tx.execute(sql`SELECT count(*)::int AS used,min(reserved_at)+${provider.window_seconds}::integer*interval '1 second' AS first_expiry,statement_timestamp() AS db_now
    FROM free_ai_reservations WHERE provider_id=${provider.id} AND reserved_at>statement_timestamp()-${provider.window_seconds}::integer*interval '1 second'`)).rows[0]
  let resetsAt=data.first_expiry
  if(!provider.request_limit)resetsAt=null
  else if(data.used>provider.request_limit){
    resetsAt=(await tx.execute(sql`SELECT reserved_at+${provider.window_seconds}::integer*interval '1 second' AS expiry FROM free_ai_reservations
      WHERE provider_id=${provider.id} ORDER BY reserved_at DESC LIMIT 1 OFFSET ${provider.request_limit-1}`)).rows[0]?.expiry??null
  }
  const cooldownUntil=provider.cooldown_until && new Date(provider.cooldown_until)>new Date(data.db_now)?provider.cooldown_until:null
  const exhausted=data.used>=provider.request_limit
  if(provider.request_limit && cooldownUntil && (!exhausted || !resetsAt || new Date(resetsAt)<new Date(cooldownUntil)))resetsAt=cooldownUntil
  return {used:data.used,resetsAt,cooldownUntil,exhausted:exhausted||Boolean(cooldownUntil)}
}

const routeFields=sql`r.operation,r.model,r.priority,r.allow_external AS "allowExternal",r.free_confirmed AS "freeConfirmed"`

async function reviewerConflict(tx,org,model,op,except=null){
  return (await tx.execute(sql`SELECT 1 FROM free_ai_routes r JOIN free_ai_providers p ON p.id=r.provider_id
    WHERE (p.org_id=${org} OR p.shared) AND p.removed_at IS NULL AND p.enabled AND (${except}::uuid IS NULL OR p.id<>${except}::uuid)
      AND lower(r.model)=lower(${model}) AND (r.operation='review')<>(${op}='review') LIMIT 1`)).rowCount>0
}

function policy(provider,route,env){
  if(!provider.enabled || provider.api_access?.off)return 'disabled'
  const mediaKinds={vision:['ollama','llama.cpp'],ocr:['local-cli','ollama','llama.cpp'],asr:['local-cli'],'image-generation':['local-cli','comfyui'],'video-generation':['comfyui']}
  if(mediaKinds[route.operation] && (!provider.local || !mediaKinds[route.operation].includes(provider.kind)))return 'policy'
  if(['comfyui','local-cli'].includes(provider.kind) && !mediaKinds[route.operation])return 'policy'
  if(route.operation==='embeddings' && (!provider.local || !['ollama','llama.cpp'].includes(provider.kind)))return 'policy'
  if(route.operation==='image-search'&&!imageSearchKinds.has(provider.kind))return 'policy'
  const verified=provider.account_snapshot
  if(!provider.local && verified?.revision===provider.revision){
    if(verified.positiveChargeUsd>0)return 'policy'
    const price=verified.modelPrices?.find(p=>p.model===route.model)
    if(price && (price.inputUsdPerToken>0 || price.outputUsdPerToken>0))return 'policy'
  }
  const bound=bindings(provider,env)
  if(provider.local){
    if(!localKinds.has(provider.kind)||!privateEndpoint(new URL(provider.base_url),provider.kind,env)||provider.key_alias)return 'policy'
    if(provider.kind==='searxng'&&!route.allowExternal)return 'policy'
  }else{
    if(!provider.free_confirmed || !route.freeConfirmed || !route.allowExternal)return 'policy'
    if((provider.kind==='openai-compatible'||provider.key_alias||provider.api_access?.encrypted) && !bound.originApproved)return 'policy'
    if(provider.key_alias&&!bound.keyConfigured)return 'key'
    if(provider.kind==='openrouter'&&route.model!=='openrouter/free'&&!route.model.endsWith(':free'))return 'policy'
  }
  return null
}

function descriptor(p,r,env){
  const bound=bindings(p,env)
  return {id:p.id,revision:p.revision,name:p.name,kind:p.kind,baseUrl:p.base_url,local:p.local,model:r.model,modelOptions:{...p.model_options,...p.model_options?.byModel?.[r.model]},
    localModelOrigin:p.local && ['ollama','llama.cpp','comfyui'].includes(p.kind) && privateEndpoint(new URL(p.base_url),p.kind,env) ? new URL(p.base_url).origin : '',
    priority:r.priority,operation:r.operation,freeConfirmed:p.local||(p.free_confirmed&&r.freeConfirmed),
    allowExternal:r.allowExternal,allowedOrigin:bound.originApproved?bound.allowedOrigin:''}
}

export async function listFreeAiRoutes(db,{org,actor,operation:op,model='',channels=[],env=process.env}){
  return db.transaction(async tx=>{
    await member(tx,org,actor)
    const assignment=await channelSelection(tx,{org,channels,operation:op})
    if(assignment===null)reject(422,'Для выбранных каналов настроены разные модели. Запустите операцию для каждого канала отдельно.')
    const providers=(await tx.execute(sql`SELECT * FROM free_ai_providers WHERE (org_id=${org} OR shared) AND removed_at IS NULL`)).rows
    const byId=new Map(providers.map(p=>[p.id,p]))
    const selected=(await tx.execute(sql`SELECT p.id,${routeFields} FROM free_ai_routes r JOIN free_ai_providers p ON p.id=r.provider_id
      WHERE (p.org_id=${org} OR p.shared) AND p.removed_at IS NULL AND r.operation=${op} ORDER BY p.local DESC,r.priority,p.id,r.model`)).rows
    const routes=[],windows=new Map()
    for(const r of selected){
      const p=byId.get(r.id)
      if(!p || (model&&r.model!==model) || (assignment&&(r.id!==assignment.providerId || r.model!==assignment.model)) || policy(p,r,env))continue
      if(await reviewerConflict(tx,org,r.model,op))continue
      if(!windows.has(p.id))windows.set(p.id,await usage(tx,p))
      const window=windows.get(p.id)
      routes.push({...descriptor(p,r,env),exhausted:window.exhausted,retryAt:window.exhausted?window.resetsAt:null})
    }
    routes.sort((a,b)=>Number(a.exhausted)-Number(b.exhausted))
    return {configured:providers.length>0,operationConfigured:Boolean(assignment)||selected.length>0,routes}
  })
}

export async function reserveFreeAiRoute(db,{org,actor,operation:op,id,revision,model,tokens=0,channels=[],env=process.env}){
  return db.transaction(async tx=>{
    await member(tx,org,actor)
    // Keep changing operation assignments and reserving a reviewer mutually consistent.
    await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR SHARE`)
    const p=(await tx.execute(sql`SELECT * FROM free_ai_providers WHERE id=${id} AND (org_id=${org} OR shared) AND removed_at IS NULL FOR UPDATE`)).rows[0]
    if(!p||p.revision!==revision)return {ok:false,reason:'changed'}
    const r=(await tx.execute(sql`SELECT ${routeFields} FROM free_ai_routes r WHERE provider_id=${id} AND operation=${op} AND model=${model}`)).rows[0]
    if(!r)return {ok:false,reason:'changed'}
    const assignment=await channelSelection(tx,{org,channels,operation:op})
    if(assignment===null || (assignment && (assignment.providerId!==id || assignment.model!==model)))return {ok:false,reason:'changed'}
    const denied=policy(p,r,env)
    if(denied)return {ok:false,reason:denied}
    if(await reviewerConflict(tx,org,model,op))return {ok:false,reason:'policy'}
    const window=await usage(tx,p)
    if(window.exhausted)return {ok:false,reason:'quota',retryAt:window.resetsAt}
    if(!Number.isSafeInteger(tokens)||tokens<0)reject(422,'Некорректный резерв токенов')
    const group=p.model_options?.quotaAccount
    const quotaScope=p.shared?'shared':org
    let members=[p]
    if(group){
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${quotaScope}),hashtext(${group}))`)
      members=(await tx.execute(sql`SELECT * FROM free_ai_providers WHERE (${p.shared} AND shared OR NOT ${p.shared} AND NOT shared AND org_id=${org}) AND model_options->>'quotaAccount'=${group}`)).rows
    }
    const ids=sql.join(members.map(m=>sql`${m.id}::uuid`),sql`,`)
    const counters=async onlyModel=>(await tx.execute(sql`SELECT count(*) FILTER(WHERE completed_at IS NULL AND reserved_at>now()-interval '30 minutes') AS concurrency,
      count(*) FILTER(WHERE reserved_at>now()-interval '1 minute') AS "requestsMinute",count(*) AS "requestsDay",
      coalesce(sum(reserved_tokens) FILTER(WHERE reserved_at>now()-interval '1 minute'),0) AS "tokensMinute",
      coalesce(sum(reserved_tokens),0) AS "tokensDay" FROM free_ai_reservations
      WHERE provider_id IN (${ids}) AND (${onlyModel}::text IS NULL OR model=${onlyModel}) AND reserved_at>now()-interval '1 day'`)).rows[0]
    for(const onlyModel of [null,model]){
      const controls=members.filter(member=>!member.removed_at)
        .map(member=>onlyModel?member.model_options?.byModel?.[onlyModel]:member.model_options).filter(Boolean)
      const keys=['concurrency','requestsMinute','requestsDay','tokensMinute','tokensDay']
      if(!controls.some(c=>keys.some(k=>c[k]!=null)))continue
      const used=await counters(onlyModel)
      let retry=0
      for(const key of keys){
        const limits=controls.map(c=>c[key]).filter(n=>n!=null)
        if(!limits.length)continue
        const cap=Math.min(...limits),weight=key.startsWith('tokens')?tokens:1
        const shortage=Number(used[key])+weight-cap
        if(shortage<=0)continue
        // Determine when enough reservations leave this sliding window to admit the request.
        const seconds=key.endsWith('Day')?86400:key==='concurrency'?1800:60
        const amount=key.startsWith('tokens')?sql`reserved_tokens`:sql`1`
        const released=(await tx.execute(sql`SELECT reserved_at+${seconds}*interval '1 second' AS available FROM (
          SELECT reserved_at,id,sum(${amount}) OVER(ORDER BY reserved_at,id) AS freed FROM free_ai_reservations
          WHERE provider_id IN (${ids}) AND (${onlyModel}::text IS NULL OR model=${onlyModel}) AND reserved_at>now()-${seconds}*interval '1 second'
            AND (${key}!='concurrency' OR completed_at IS NULL)
        ) slots WHERE freed>=${shortage} ORDER BY reserved_at,id LIMIT 1`)).rows[0]
        const next=key==='concurrency'?Date.now()+60000:released?new Date(released.available).getTime():Date.now()+seconds*1000
        retry=Math.max(retry,next)
      }
      if(retry)return {ok:false,reason:'quota',retryAt:new Date(retry)}
    }
    const requestId=randomUUID()
    await tx.execute(sql`INSERT INTO free_ai_reservations(id,provider_id,provider_revision,actor_id,operation,model) VALUES(
      ${requestId},${id},${revision},${actor},${op},${model})`)
    if(tokens)await tx.execute(sql`UPDATE free_ai_reservations SET reserved_tokens=${tokens} WHERE id=${requestId}`)
    await tx.execute(sql`UPDATE free_ai_providers SET last_reserved_at=clock_timestamp() WHERE id=${id}`)
    const bound=bindings(p,env)
    return {ok:true,requestId,route:{...descriptor(p,r,env),apiKey:providerKey(p,bound,env)}}
  })
}

export async function finishFreeAiRoute(db,reservation,tokens,limits,reportedUsd){
  if(!reservation?.requestId)return
  const actual=Number.isSafeInteger(tokens)&&tokens>=0?tokens:null
  await db.execute(sql`UPDATE free_ai_reservations SET completed_at=now(),reserved_tokens=coalesce(${actual}::bigint,reserved_tokens)
    WHERE id=${reservation.requestId} AND completed_at IS NULL`)
  const hasCost=Number.isFinite(reportedUsd)&&reportedUsd>=0
  if((limits||hasCost) && reservation.route){
    const checkedAt=new Date().toISOString()
    const snapshot=JSON.stringify({revision:reservation.route.revision,...(limits?{limits,limitsCheckedAt:checkedAt}:{}),
      ...(hasCost?{lastChargeUsd:reportedUsd,chargeCheckedAt:checkedAt}:{}),...(reportedUsd>0?{positiveChargeUsd:reportedUsd}:{})})
    await db.execute(sql`UPDATE free_ai_providers SET account_snapshot=coalesce(account_snapshot,'{}'::jsonb)||${snapshot}::jsonb
      WHERE id=${reservation.route.id} AND revision=${reservation.route.revision}`)
  }
}
export async function recordFreeAiRateLimit(db,{org,id,revision,retryAfterSeconds}){
  const seconds=Number.isFinite(retryAfterSeconds)&&retryAfterSeconds>0?Math.min(31536000,Math.ceil(retryAfterSeconds)):null
  const result=await db.execute(sql`UPDATE free_ai_providers SET cooldown_until=greatest(cooldown_until,
    clock_timestamp()+coalesce(${seconds}::integer,window_seconds)*interval '1 second')
    WHERE (org_id=${org} OR shared) AND id=${id} AND revision=${revision} RETURNING cooldown_until`)
  return result.rows[0] ? new Date(result.rows[0].cooldown_until) : null
}

export function registerFreeAiProviders(app,db,user,fail,env=process.env){
  for(const base of ['/api/organizations/:id/free-ai-providers','/api/ai/providers']){
  const shared=base==='/api/ai/providers'
  const scope=org=>shared?sql`shared`:sql`org_id=${org} AND NOT shared`
  const authorize=(tx,org,actor)=>shared?requireWorkspaceOwner(tx,actor,fail):requireOrganizationOwner(tx,actor,org,fail)
  if(shared)app.delete(base+'/:provider',async req=>{
    const actor=await user(req),id=uuid.parse(req.params.provider)
    const {revision}=z.strictObject({revision:z.number().int().positive()}).parse(req.body)
    return db.transaction(async tx=>{
      await requireWorkspaceOwner(tx,actor,fail)
      const removed=await tx.execute(sql`UPDATE free_ai_providers
        SET removed_at=now(),enabled=false,revision=revision+1,updated_by=${actor.id},updated_at=now()
        WHERE id=${id} AND shared AND removed_at IS NULL AND revision=${revision}`)
      if(!removed.rowCount)fail(409,'Подключение уже изменилось. Обновите список.')
      return {id}
    })
  })
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await authorize(tx,org,actor.id)
      const rows=(await tx.execute(sql`SELECT * FROM free_ai_providers WHERE ${scope(org)} AND removed_at IS NULL ORDER BY local DESC,name,id`)).rows
      const providers=[]
      for(const row of rows){
        const {originRef,originApproved,keyRef,keyConfigured}=bindings(row,env)
        const routes=(await tx.execute(sql`SELECT ${routeFields} FROM free_ai_routes r WHERE provider_id=${row.id} ORDER BY operation,priority,model`)).rows
        providers.push({id:row.id,name:row.name,kind:row.kind,baseUrl:row.base_url,local:row.local,enabled:row.enabled,
          freeConfirmed:row.free_confirmed,keyAlias:row.key_alias,keyRef,keyConfigured,originRef,originApproved,apiDisconnected:row.api_access?.off===true,revision:row.revision,
          accountSnapshot:row.account_snapshot?.revision===row.revision?row.account_snapshot:null,modelOptions:row.model_options||{},requestLimit:row.request_limit,windowSeconds:row.window_seconds,...await usage(tx,row),routes})
      }
      return {freeOnly:true,providers}
    })
  })
  app.post(base+'/:provider/models',async req=>{
    const actor=await user(req),org=req.params.id,id=uuid.parse(req.params.provider)
    const result=await db.transaction(async tx=>{
      await authorize(tx,org,actor.id)
      const p=(await tx.execute(sql`SELECT * FROM free_ai_providers WHERE id=${id} AND ${scope(org)} AND removed_at IS NULL FOR SHARE`)).rows[0]
      if(!p)fail(404,'Поставщик недоступен')
      const routes=(await tx.execute(sql`SELECT ${routeFields} FROM free_ai_routes r WHERE provider_id=${id} ORDER BY priority,model`)).rows
      const route=routes.find(r=>!policy({...p,account_snapshot:null},r,env))
      if(!route)fail(409,'Включите разрешённый бесплатный маршрут.')
      const binding=bindings(p,env)
      return {config:{...descriptor(p,route,env),apiKey:providerKey(p,binding,env)},configured:routes.map(r=>r.model)}
    })
    const answer=await inspectFreeModels(result.config)
    if(answer.status!==200)fail(answer.status,answer.error)
    const snapshot={revision:result.config.revision,account:answer.data.account,modelPrices:answer.data.modelPrices.filter(p=>result.configured.includes(p.model)),
      checkedAt:answer.data.checkedAt,...(answer.data.limits?{limits:answer.data.limits,limitsCheckedAt:answer.data.checkedAt}:{})}
    await db.execute(sql`UPDATE free_ai_providers SET account_snapshot=coalesce(account_snapshot,'{}'::jsonb)||${JSON.stringify(snapshot)}::jsonb WHERE id=${id} AND ${scope(org)} AND removed_at IS NULL AND revision=${result.config.revision}`)
    return {...answer.data,modelPrices:snapshot.modelPrices,missing:result.configured.filter(m=>!answer.data.models.includes(m))}
  })
  app.put(base+'/:provider',async req=>{
    const actor=await user(req),org=req.params.id,id=uuid.parse(req.params.provider),input=providerSchema.safeParse(req.body)
    if(!input.success)fail(422,'Проверьте поля поставщика, параметры квоты и маршруты')
    const data=input.data,url=cleanUrl(data)
    if(data.local && !privateEndpoint(new URL(url),data.kind,env))fail(422,'Локальному обработчику нужен адрес loopback или явно разрешённый локальный origin')
    if(new Set(data.routes.map(r=>JSON.stringify([r.operation,r.model]))).size!==data.routes.length)fail(422,'Операция и модель повторяются')
    if(data.routes.some(r=>r.operation==='embeddings') && (!data.local || !['ollama','llama.cpp'].includes(data.kind)))
      fail(422,'Для векторов документов выберите локальную модель Ollama или llama.cpp.')
    if(searchKinds.has(data.kind)&&data.routes.some(r=>!['search','external-search','image-search'].includes(r.operation)))fail(422,'Этот поставщик предназначен для поисковых операций')
    if(!imageSearchKinds.has(data.kind)&&data.routes.some(r=>r.operation==='image-search'))fail(422,'Для поиска изображений выберите SearXNG или Tavily')
    return db.transaction(async tx=>{
      await authorize(tx,org,actor.id)
      if(data.apiAccess || data.disconnectApi){
        if(!shared || data.local || (data.apiAccess && data.disconnectApi))fail(422,'Выберите внешнее подключение общего каталога.')
        if(data.apiAccess && data.apiAccess.origin!==new URL(url).origin)fail(422,'Проверьте адрес сервиса для передачи ключа.')
      }
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ai-provider-settings'))`)
      const existing=(await tx.execute(sql`SELECT org_id,revision FROM free_ai_providers WHERE ${scope(org)} AND removed_at IS NULL AND id=${id} FOR UPDATE`)).rows[0]
      const anchor=org??existing?.org_id??(await tx.execute(sql`SELECT id FROM organizations ORDER BY id LIMIT 1`)).rows[0]?.id
      if(!anchor)fail(409,'Сначала создайте организацию.')
      if((existing?.revision??0)!==data.revision)fail(409,'Настройки изменились. Обновите список.')
      if(data.enabled){
        const reviewers=new Set(data.routes.filter(r=>r.operation==='review').map(r=>r.model.toLowerCase()))
        for(const r of data.routes){
          if((r.operation!=='review' && reviewers.has(r.model.toLowerCase())) || await reviewerConflict(tx,anchor,r.model,r.operation,id))
            fail(422,'Для независимой рецензии укажите отдельную модель')
        }
      }
      let saved
      try{
        saved=await tx.execute(sql`INSERT INTO free_ai_providers(id,org_id,name,kind,base_url,local,enabled,free_confirmed,key_alias,request_limit,window_seconds,updated_by,shared)
          VALUES(${id},${anchor},${data.name},${data.kind},${url},${data.local},${data.enabled},${data.freeConfirmed},${data.keyAlias},${data.requestLimit},${data.windowSeconds},${actor.id},${shared})
          ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,base_url=excluded.base_url,local=excluded.local,
          enabled=excluded.enabled,free_confirmed=excluded.free_confirmed,key_alias=excluded.key_alias,request_limit=excluded.request_limit,
          window_seconds=excluded.window_seconds,account_snapshot=NULL,updated_by=excluded.updated_by,updated_at=now(),revision=free_ai_providers.revision+1
          WHERE free_ai_providers.org_id=excluded.org_id AND free_ai_providers.shared=excluded.shared AND free_ai_providers.removed_at IS NULL AND free_ai_providers.revision=${data.revision} RETURNING *`)
      }catch(error){
        if(error.code==='23505'||error.cause?.code==='23505')fail(409,'Это подключение уже зарегистрировано')
        throw error
      }
      if(!saved.rowCount)fail(409,'Идентификатор подключения недоступен')
      if(data.apiAccess || data.disconnectApi){
        const provider=saved.rows[0]
        const access=data.disconnectApi?{off:true}:{origin:data.apiAccess.origin,
          encrypted:data.apiAccess.key?encryptConnection(env,connectionBinding(provider),data.apiAccess.key):provider.api_access?.encrypted}
        await tx.execute(sql`UPDATE free_ai_providers SET api_access=${JSON.stringify(access)}::jsonb WHERE id=${id}`)
      }
      if(data.modelOptions!==undefined)await tx.execute(sql`UPDATE free_ai_providers SET model_options=${JSON.stringify(data.modelOptions)}::jsonb WHERE id=${id}`)
      await tx.execute(sql`DELETE FROM free_ai_routes WHERE provider_id=${id}`)
      if(data.routes.length)await tx.execute(sql`INSERT INTO free_ai_routes(provider_id,operation,model,priority,allow_external,free_confirmed)
        SELECT ${id},r.operation,r.model,r.priority,r."allowExternal",r."freeConfirmed" FROM jsonb_to_recordset(${JSON.stringify(data.routes)}::jsonb)
        AS r(operation text,model text,priority int,"allowExternal" boolean,"freeConfirmed" boolean)`)
      const {keyRef,originRef}=bindings(saved.rows[0],env)
      return {id,revision:saved.rows[0].revision,keyRef,originRef}
    })
  })
  }
}
