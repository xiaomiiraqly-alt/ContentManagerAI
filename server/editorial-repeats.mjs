import {perceptualHashes,similarHash,mediaIds} from './perceptual-repeats.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute,recordFreeAiRateLimit} from './free-ai-providers.mjs'
import {requestLocalEmbeddings} from './local-embeddings.mjs'

const pageSize=24
const schema=z.strictObject({
  id:z.uuid().optional(),days:z.union([z.literal(30),z.literal(90),z.literal(180),z.literal(365)]),
  offset:z.number().int().min(0).max(1000000).default(0),title:z.string().trim().min(1).max(180),body:z.string().max(30000),
  tag:z.string().max(120),facts:z.array(z.string().max(1000)).max(50),files:z.array(z.uuid()).max(300),
  semantic:z.boolean().default(false)
})
const words=text=>new Set((text??'').normalize('NFKC').toLowerCase().replaceAll('ё','е').match(/[\p{L}\p{N}]{2,}/gu)??[])
function similarity(a,b){
  if(!a.size||!b.size)return 0
  let common=0
  for(const word of a)if(b.has(word))common++
  return 2*common/(a.size+b.size)
}
export function compareEditorial(candidate,entry){
  const reasons=[]
  if(similarity(words(candidate.title),words(entry.title))>=0.72)reasons.push('Похожий заголовок')
  if(similarity(words(candidate.body),words(entry.body))>=0.66)reasons.push('Похожий текст')
  const other=entry.content??{}
  if(candidate.facts.some(fact=>other.facts?.some(row=>similarity(words(fact),words(row.claim))>=0.78)))reasons.push('Повторяется утверждение')
  const media=[other.imageAssetId,...(other.intakeAssetIds??[]),...Object.values(other.channelFiles??{}).flatMap(rows=>rows.flatMap(row=>[row.id,row.variantOf]))]
  if(candidate.files.some(id=>media.includes(id)))reasons.push('Повторно использован файл')
  return reasons
}

async function vectorScores(db,org,actor,query,rows) {
  const relevant=rows
  if(!relevant.length)return {}
  const key={org,actor,operation:'embeddings'}
  const {routes}=await listFreeAiRoutes(db,key)
  for(const route of routes.filter(row=>row.local && (rows.every(r=>r.org===org)||['127.0.0.1','[::1]'].includes(new URL(row.baseUrl).hostname)))){
    const held=await reserveFreeAiRoute(db,{...key,id:route.id,revision:route.revision,model:route.model,tokens:4800*(relevant.length+1)})
    if(!held.ok)continue
    // Compare representations prepared by the same model with the same passage prefix.
    const input=[query,...relevant.map(row=>row.title+' '+row.body)].map(text=>text.slice(0,1200))
    const result=await requestLocalEmbeddings(input,held.route,{purpose:'passage'}).finally(()=>finishFreeAiRoute(db,held))
    if(result.status===429)await recordFreeAiRateLimit(db,{org,id:route.id,revision:route.revision,retryAfterSeconds:result.retryAfterSeconds})
    if(result.status!==200)continue
    const [base,...vectors]=result.vectors
    return {scores:new Map(vectors.map((v,i)=>[relevant[i].id,v.reduce((sum,n,j)=>sum+n*base[j],0)]))}
  }
  return {notice:'Векторная модель недоступна или её квота исчерпана. Показаны совпадения слов, фактов и вложений.'}
}

export function registerEditorialRepeats(app,db,user,fail,root){
  app.post('/api/organizations/:id/editorial-repeats',async req=>{
    const actor=await user(req),org=req.params.id,input=schema.parse(req.body)
    return assessEditorialHistory(db,root,org,actor,input,fail)
  })
}

export async function assessEditorialHistory(db,root,org,actor,input,fail){
    const result=await db.transaction(async tx=>{
      const access=await tx.execute(sql`SELECT 1 FROM memberships WHERE user_id=${actor.id} AND org_id=${org} AND role IN ('editor','admin','approver') FOR SHARE`)
      if(!access.rowCount)fail(403,'Недостаточно прав для проверки.')
      const matches=await tx.execute(sql`WITH visible AS (SELECT org_id FROM memberships WHERE user_id=${actor.id}),
        anchor AS (SELECT weekly_series_id,archive_source_id FROM materials WHERE id=${input.id??null} AND org_id=${org}),
        history AS (
          SELECT p.id,p.org_id AS org,p.title,p.body,p.content,
            coalesce((SELECT max(coalesce(m.published_at,m.confirmed_at)) FROM manual_placements m WHERE m.material_id=p.id),p.planned_on::timestamptz) AS stamp
          FROM materials p JOIN visible v ON v.org_id=p.org_id WHERE p.id IS DISTINCT FROM ${input.id??null}::uuid
            AND NOT EXISTS(SELECT 1 FROM anchor a WHERE a.weekly_series_id=p.weekly_series_id)
          UNION ALL SELECT a.id,c.org_id,left(split_part(a.original_text,E'\\n',1),180),a.original_text,'{}'::jsonb,a.published_at
          FROM publication_archive a JOIN channels c ON c.id=a.channel_id JOIN visible v ON v.org_id=c.org_id
          WHERE NOT EXISTS(SELECT 1 FROM anchor x WHERE x.archive_source_id=a.id)
        ) SELECT id,org,title,left(body,12000) AS body,jsonb_build_object('tag',content->'tag','facts',content->'facts','intakeAssetIds',content->'intakeAssetIds',
          'imageAssetId',content->'imageAssetId','channelFiles',content->'channelFiles') AS content,stamp,
          count(*) OVER() AS total,count(*) FILTER(WHERE org=${org} AND content->>'tag'=${input.tag}) OVER() AS rubric
        FROM history WHERE stamp>=current_date-${input.days}::integer AND stamp<current_date+1 ORDER BY stamp DESC,id OFFSET ${input.offset} LIMIT ${pageSize}`)
      return matches.rows
    })
    const {scores,notice}=input.semantic ? await vectorScores(db,org,actor.id,input.title+' '+input.body,result) : {}
    const hashes=input.files.length?await perceptualHashes(db,root,[...input.files,...result.flatMap(r=>mediaIds(r.content))],actor.id):new Map()
    const own=input.files.map(id=>hashes.get(id)).filter(Boolean)
    const matches=[]
    for(const entry of result){
      const reasons=compareEditorial(input,entry)
      const related=mediaIds(entry.content).map(id=>hashes.get(id)).filter(Boolean)
      if(own.some(a=>related.some(b=>similarHash(a,b))))reasons.push('Похожее изображение по визуальному отпечатку')
      const score=scores?.get(entry.id)
      if(score>=0.88)reasons.push('Близкий смысл по локальной модели')
      if(reasons.length)matches.push({id:entry.id,organization:entry.org,title:entry.title,date:entry.stamp,reasons,score,excerpt:entry.body.slice(0,300),
        angle:'Сопоставьте сведения, появившиеся после материала «'+entry.title.slice(0,100)+'», и укажите дату нового наблюдения или решения.'})
    }
    const total=Number(result[0]?.total??0)
    return {matches,total,rubricCount:Number(result[0]?.rubric??0),next:input.offset+pageSize<total?input.offset+pageSize:null,notice}
}
