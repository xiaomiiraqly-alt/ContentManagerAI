import {sql} from 'drizzle-orm'
import {runEditorialAi} from './editorial-ai.mjs'
import {editorialInputs} from '../src/editorial-evidence.js'
import {assessEditorialHistory} from './editorial-repeats.mjs'
import {mediaIds} from './perceptual-repeats.mjs'
import {compareSources,comparisonKey} from '../src/source-comparison.js'
const reject=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
export async function independentReleaseReview(db,id,revision,actor,root){
  const row=(await db.execute(sql`SELECT p.*,m.role FROM materials p JOIN memberships m ON m.org_id=p.org_id
    AND m.user_id=${actor.id} AND m.role IN ('approver','admin') WHERE p.id=${id} AND p.revision=${revision}`)).rows[0]
  if(!row)return null
  const post=row.content,facts=post.facts??[],sources=post.sources??[],today=new Date().toISOString().slice(0,10)
  const open=facts.find(f=>['disputed','outdated'].includes(f.state)||f.due&&f.due<today)
  if(open)reject(409,'Перед согласованием обновите утверждение: '+open.claim)
  const conflict=compareSources(sources)
  if(conflict.length && !(post.sourceResolution?.note?.trim() && post.sourceResolution.key===comparisonKey(sources)))reject(409,'Сверьте расхождения источников и запишите решение: '+conflict[0].reason)
  const configured=process.env.EDITOR_AI_REVIEW_MODEL || (await db.execute(sql`SELECT 1 FROM local_model_routes WHERE org_id=${row.org_id} AND action='review'
    UNION ALL SELECT 1 FROM free_ai_routes r JOIN free_ai_providers p ON p.id=r.provider_id WHERE p.org_id=${row.org_id} AND p.enabled AND r.operation='review' LIMIT 1`)).rowCount
  const history=await assessEditorialHistory(db,root,row.org_id,actor,{id,days:90,offset:0,title:row.title,body:row.body,tag:post.tag??'',
    facts:facts.map(f=>f.claim),files:mediaIds(post),semantic:true},reject)
  const repeats={matches:history.matches.filter(m=>!post.repeatExceptions?.[m.id]).map(m=>({id:m.id,title:m.title,reasons:m.reasons})),
    total:history.total,notice:history.notice??null,more:history.next!==null}
  if(!configured)return {mode:'rules',repeats,checkedAt:new Date().toISOString(),conflicts:conflict}
  const reviewed=[],evidence=sources.slice(0,6),contexts=editorialInputs({...post,platforms:post.platforms??[]},evidence,{})
  const versions=new Map()
  for(const key of ['base',...(post.platforms??[])]){
    const text=key==='base'?row.body:post.versions?.[key]??row.body
    if(!text?.trim())continue
    if(!versions.has(text))versions.set(text,[])
    versions.get(text).push(key)
  }
  for(const [body,keys] of versions){
    const response=await runEditorialAi(db,actor,{organization:row.org_id,materialId:id,action:'review',title:row.title,category:post.tag??'',body,
      channels:keys.includes('base')?post.platforms:keys,evidence,sourceConflict:post.sourceConflict??'',materialContext:contexts,allowExternal:false})
    if(response.status!==200)reject(response.status,'Независимая рецензия не завершена. '+(response.error??'Повторите согласование.'))
    const critical=response.data.findings.find(f=>f.severity==='critical')
    if(critical)reject(409,'Критическая ошибка в '+keys.join(', ')+': '+critical.quote+' — '+critical.comment)
    reviewed.push({keys,model:response.model,findings:response.data.findings})
  }
  return {mode:'model',repeats,versions:reviewed,checkedAt:new Date().toISOString()}
}
