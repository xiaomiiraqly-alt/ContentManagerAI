import {createHash} from 'node:crypto'
import {searchDomain} from '../src/search-site.js'
import {externalMaterialAllowed,detectSensitivity,tagAiOperation} from './data-policy.mjs'
import {sql} from 'drizzle-orm'
import {organizationProfile} from './editorial-policy.mjs'
import {listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute,recordFreeAiRateLimit} from './free-ai-providers.mjs'
import {requestFreeSearch,requestFreeImageSearch} from './free-search-transport.mjs'

const enginesByAction=new Map([['search',new Set(['searxng','tavily','exa'])],['image-search',new Set(['searxng','tavily'])]])
const recoveryStop={status:503,error:'Поиск приостановлен до сверки восстановленной базы'}

function withinSite(result,site){
  try{
    const url=new URL(result.url)
    const host=url.hostname.replace(/\.$/,'')
    return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&(host===site||host.endsWith('.'+site))
  }catch{return false}
}

function cacheKey(namespace,org,actor,route,query,site){
  const parts=[namespace+'-v1',org,actor,route.id,route.revision,route.kind,route.model,query,...(site?[site]:[])]
  return namespace+':'+createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

async function canSend(tx){
  const result=await tx.execute(sql`SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL FOR SHARE`)
  return result.rowCount===1
}

export async function runSourceSearch(db,actor,input,{env=process.env,transport,signal}={}){
  const org=input?.organization,query=typeof input?.query==='string'?input.query.trim():''
  const operation=input?.action,engines=enginesByAction.get(operation)
  const namespace=operation==='image-search'?'image-search':'source-search'
  const execute=transport??(operation==='image-search'?requestFreeImageSearch:requestFreeSearch)
  if(!actor?.id)return {status:403,error:'Для поиска требуется доступ редактора'}
  if(!engines||!org||!query||query.length>500)return {status:422,error:'Введите поисковый запрос длиной от 1 до 500 символов'}
  const site=searchDomain(input.site)
  if(site===null)return {status:422,error:'Введите публичное доменное имя сайта без адреса страницы'}
  const searchPhrase=site?query+' site:'+site:query
  if(searchPhrase.length>500)return {status:422,error:'Длина запроса вместе с доменом не должна превышать 500 символов'}
  if(detectSensitivity(query).length || input.materialId && !(await externalMaterialAllowed(db,org,input.materialId)))return {status:403,error:'Передача запроса ограничена политикой данных.'}
  if(input.allowExternal!==true)return {status:403,error:'Подтвердите передачу поискового запроса внешним поисковым системам'}
  const context={org,actor:actor.id,operation,env}
  try{
    const profile=await organizationProfile(db,org)
    if(profile.value.externalSearch==='deny')return {status:403,error:'Редакционный профиль организации запрещает внешний поиск.'}
    const registry=await listFreeAiRoutes(db,context)
    const choices=registry.routes.filter(route=>engines.has(route.kind)&&route.allowExternal).map(route=>({route,key:cacheKey(namespace,org,actor.id,route,query,site)}))
    if(!choices.length)return {status:503,error:'Для учреждения не подключён разрешённый бесплатный поиск'}
    const cached=await db.execute(sql`SELECT cache_key,result FROM ai_result_cache WHERE org_id=${org} AND actor_id=${actor.id}
      AND cache_key IN (SELECT jsonb_array_elements_text(${JSON.stringify(choices.map(c=>c.key))}::jsonb))`)
    const matches=new Map(cached.rows.map(row=>[row.cache_key,row.result]))
    for(const {route,key} of choices){
      const entry=matches.get(key)
      if(entry && entry.expiresAt>Date.now())return {status:200,data:{results:entry.results,provider:route.name}}
    }
    let retryAt=null,lastError=null
    function postpone(date){
      const time=new Date(date||Date.now()+60000)
      if(!retryAt||time<retryAt)retryAt=time
    }
    for(const {route,key} of choices){
      const reservation=await db.transaction(async tx=>{
        if(!await canSend(tx))return {ok:false,reason:'recovery'}
        return reserveFreeAiRoute(tx,{...context,id:route.id,revision:route.revision,model:route.model})
      })
      if(!reservation.ok){
        if(reservation.reason==='recovery')return recoveryStop
        if(reservation.reason==='quota')postpone(reservation.retryAt)
        continue
      }
      // The request reservation survives provider failures. Recovery activation waits for an in-flight call.
      const response=await db.transaction(async tx=>{
        if(!await canSend(tx))return recoveryStop
        const current=await tx.execute(sql`SELECT 1 FROM free_ai_providers p JOIN memberships m ON m.org_id=p.org_id
          JOIN users u ON u.id=m.user_id WHERE p.id=${route.id} AND p.org_id=${org} AND p.revision=${route.revision}
          AND p.enabled AND u.id=${actor.id} AND NOT u.disabled AND m.role IN ('editor','approver','admin') FOR SHARE OF p,m,u`)
        if(!current.rowCount)return {status:403,error:'Доступ или настройки поиска изменились.'}
        if(input.materialId && !(await externalMaterialAllowed(tx,org,input.materialId)))return {status:403,error:'Класс материала изменился.'}
        return execute(searchPhrase,reservation.route,{env,signal})
      }).finally(()=>finishFreeAiRoute(db,reservation))
      if(response===recoveryStop)return response
      if(response.status===200 && Array.isArray(response.data?.results)){
        const results=site?response.data.results.filter(result=>withinSite(result,site)):response.data.results
        const entry={kind:namespace,results,expiresAt:Date.now()+60*60*1000}
        await db.transaction(async tx=>{
          await tagAiOperation(tx,input,true)
          await tx.execute(sql`INSERT INTO ai_result_cache(org_id,actor_id,cache_key,result)
          VALUES(${org},${actor.id},${key},${JSON.stringify(entry)}::jsonb)
          ON CONFLICT(org_id,actor_id,cache_key) DO UPDATE SET result=excluded.result`)
        })
        return {status:200,data:{results,provider:route.name}}
      }
      if(response.status===429){
        postpone(await recordFreeAiRateLimit(db,{org,id:route.id,revision:route.revision,retryAfterSeconds:response.retryAfterSeconds}))
      }else{
        lastError={status:response.status===200?502:response.status,error:response.error||'Поисковый сервис не вернул результаты'}
      }
    }
    if(retryAt)return {status:429,defer:true,retryAt,error:'Бесплатная квота поиска исчерпана. Запрос отложен'}
    return lastError??{status:503,error:'Разрешённый поисковый маршрут недоступен'}
  }catch(error){
    if(error.statusCode===403)return {status:403,error:'Нет доступа к поиску учреждения'}
    throw error
  }
}
