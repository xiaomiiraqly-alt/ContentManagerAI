import {activeDocument} from './knowledge-policy.mjs'
import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute,recordFreeAiRateLimit} from './free-ai-providers.mjs'
import {requestLocalEmbeddings} from './local-embeddings.mjs'

const pageBatch=8
const failure=(statusCode,message,extra={})=>Object.assign(new Error(message),{statusCode,...extra})

function fragments(org){
  return sql`FROM knowledge_documents d
    JOIN knowledge_versions v ON v.document_id=d.id AND v.revision=d.revision
    JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.state='clean' AND a.sha256=v.source_hash
    JOIN knowledge_chunks c ON c.document_id=d.id AND c.revision=d.revision AND c.page BETWEEN 1 AND v.page_count
    WHERE ${activeDocument(org)}`
}

function matchingCache(ctx,route,purpose){
  return sql`e.org_id=${ctx.org} AND e.actor_id=${ctx.actor} AND e.provider_id=${route.id}
    AND e.provider_revision=${route.revision} AND e.model=${route.model} AND e.purpose=${purpose}`
}

async function member(tx,ctx){
  const found=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${ctx.org} AND m.user_id=${ctx.actor} AND NOT u.disabled
    AND m.role IN ('editor','approver','admin') FOR SHARE OF m,u`)
  if(!found.rowCount)throw failure(403,'Нет доступа к семантическому поиску учреждения.')
}

async function pending(db,ctx,route,limit){
  return (await db.execute(sql`SELECT DISTINCT c.body_hash AS hash
    ${fragments(ctx.org)} AND NOT EXISTS(SELECT 1 FROM knowledge_embeddings e
      WHERE ${matchingCache(ctx,route,'passage')} AND e.input_hash=c.body_hash)
    ORDER BY c.body_hash LIMIT ${limit}`)).rows
}

async function queryVector(db,ctx,route,hash){
  return (await db.execute(sql`SELECT e.embedding FROM knowledge_embeddings e
    WHERE ${matchingCache(ctx,route,'query')} AND e.input_hash=${hash}`)).rows[0]?.embedding
}

async function embed(db,ctx,route,purpose,items,transport){
  const reserve=await db.transaction(async tx=>{
    if(ctx.background)await backgroundAccess(tx,ctx)
    return reserveFreeAiRoute(tx,{...ctx,id:route.id,revision:route.revision,model:route.model,tokens:items.reduce((sum,item)=>sum+(item.text?Buffer.byteLength(item.text):16000),0)})
  })
  if(!reserve.ok){
    if(reserve.reason==='quota')throw quota(reserve.retryAt)
    throw failure(503,'Настройки векторной модели изменились.')
  }
  const reply=await db.transaction(async tx=>{
    await member(tx,ctx)
    if(ctx.background)await backgroundAccess(tx,ctx)
    const guard=await tx.execute(sql`SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL FOR SHARE`)
    if(!guard.rowCount)throw failure(503,'Выполнение приостановлено до сверки восстановленной базы.')
    const enabled=await tx.execute(sql`SELECT 1 FROM free_ai_providers WHERE id=${route.id}
      AND org_id=${ctx.org} AND revision=${route.revision} AND enabled AND local FOR SHARE`)
    if(!enabled.rowCount)throw failure(503,'Настройки локальной модели изменились.')
    let entries=items
    if(purpose==='passage'){
      entries=[]
      for(const item of items){
        const row=(await tx.execute(sql`SELECT c.body ${fragments(ctx.org)} AND c.body_hash=${item.hash}
          ORDER BY d.id,c.page,c.part LIMIT 1 FOR SHARE OF d,v,a,c`)).rows[0]
        if(row)entries.push({hash:item.hash,text:row.body.slice(0,4000)})
      }
    }
    if(!entries.length)return {status:200}
    const result=await transport(entries.map(item=>item.text),reserve.route,{purpose})
    if(result.status!==200)return result
    if(result.vectors?.length!==entries.length)throw failure(502,'Векторная модель вернула неполный результат.')
    const rows=entries.map((item,i)=>{
      const vector=result.vectors[i]
      if(vector?.length!==384||!vector.every(Number.isFinite))throw failure(502,'Модель вернула некорректный вектор.')
      return sql`(${ctx.org},${ctx.actor},${route.id},${route.revision},${route.model},${purpose},${item.hash},${'{'+vector.join(',')+'}'}::real[])`
    })
    await tx.execute(sql`INSERT INTO knowledge_embeddings(org_id,actor_id,provider_id,provider_revision,model,purpose,input_hash,embedding)
      VALUES ${sql.join(rows,sql`,`)} ON CONFLICT DO NOTHING`)
    return {status:200}
  }).finally(()=>finishFreeAiRoute(db,reserve))
  if(reply.status===429)throw quota(await recordFreeAiRateLimit(db,{org:ctx.org,id:route.id,revision:route.revision,retryAfterSeconds:reply.retryAfterSeconds}))
  if(reply.status!==200)throw failure(reply.status,reply.error||'Локальная модель недоступна.')
}

function quota(date){
  const retryAt=date?new Date(date).toISOString():null
  return failure(429,retryAt?'Исчерпана квота локальной модели. Следующая попытка с '+retryAt:'Квота недоступна до изменения лимита.',{retryAt})
}

async function rank(db,ctx,route,hash){
  return db.transaction(async tx=>{
    await member(tx,ctx)
    const rows=(await tx.execute(sql`WITH visible AS MATERIALIZED(
      SELECT d.id AS "documentId",d.title,d.revision,c.page,c.part,c.body,c.body_hash,lower(substring(a.name FROM '[.]([^.]+)$')) AS format,v.asset_id AS "assetId" ${fragments(ctx.org)}
    ),query AS (
      SELECT e.embedding FROM knowledge_search_vectors e WHERE ${matchingCache(ctx,route,'query')} AND e.input_hash=${hash}
    ),scores AS MATERIALIZED(
      SELECT e.input_hash,knowledge_inner_product(e.embedding,q.embedding) AS score
      FROM knowledge_search_vectors e CROSS JOIN query q WHERE ${matchingCache(ctx,route,'passage')} AND e.input_hash IN (SELECT body_hash FROM visible)
    ),pages AS (
      SELECT DISTINCT ON ("documentId",page) "documentId",title,revision,page,left(body,500) AS snippet,"assetId",format,score
      FROM visible JOIN scores ON input_hash=body_hash ORDER BY "documentId",page,score DESC,part
    ) SELECT "documentId",title,revision,page,snippet,"assetId",format FROM pages ORDER BY score DESC,"documentId",page LIMIT 30`)).rows
    return {rows,incomplete:Boolean((await pending(tx,ctx,route,1)).length)}
  })
}

export async function semanticSearch(db,{actor,org,q},{env=process.env,transport=requestLocalEmbeddings}={}){
  if(typeof q!=='string'||!q.trim()||q.length>500)throw failure(422,'Введите поисковый запрос длиной до 500 символов.')
  q=q.trim()
  const ctx={actor:typeof actor==='string'?actor:actor?.id,org,operation:'embeddings',env}
  if(!ctx.actor)throw failure(403,'Требуется доступ редактора.')
  const listed=await listFreeAiRoutes(db,ctx)
  const routes=listed.routes.filter(r=>r.local&&['ollama','llama.cpp'].includes(r.kind))
  if(!routes.length)throw failure(503,'Для учреждения не подключена локальная векторная модель.')
  const hash=createHash('sha256').update(q).digest('hex')
  const work=[]
  for(const route of routes){
    const vector=await queryVector(db,ctx,route,hash)
    const missing=await pending(db,ctx,route,pageBatch)
    if(!missing.length&&vector)return rank(db,ctx,route,hash)
    work.push({route,vector,missing})
  }
  if(!(await db.execute(sql`SELECT 1 ${fragments(org)} LIMIT 1`)).rowCount){
    await db.transaction(tx=>member(tx,ctx))
    return {rows:[],incomplete:false}
  }
  let wait,error
  for(const {route,vector,missing} of work){
    try{
      if(!vector)await embed(db,ctx,route,'query',[{hash,text:q}],transport)
      if(missing.length)await embed(db,ctx,route,'passage',missing,transport)
      return await rank(db,ctx,route,hash)
    }catch(cause){
      if(cause.statusCode===429){
        if(!wait||cause.retryAt&&(!wait.retryAt||cause.retryAt<wait.retryAt))wait=cause
      }else if([502,503].includes(cause.statusCode))error=cause
      else throw cause
    }
  }
  throw wait??error??failure(503,'Локальная модель недоступна.')
}

async function backgroundAccess(tx,ctx){
  const guard=await tx.execute(sql`SELECT 1 FROM process_worker_control p,restore_delivery_guard g
    WHERE p.singleton AND NOT p.paused AND g.singleton AND g.recovery_id IS NULL FOR SHARE OF p,g`)
  if(!guard.rowCount)throw failure(503,'Фоновое выполнение приостановлено.')
  if(ctx.lease){
    const held=await tx.execute(sql`SELECT 1 FROM knowledge_index_jobs WHERE org_id=${ctx.org} AND actor_id=${ctx.actor}
      AND state='running' AND lease=${ctx.lease} AND next_at>now() FOR SHARE`)
    if(!held.rowCount)throw failure(409,'Задание передано другому обработчику.')
  }
}

export async function warmKnowledgeIndex(db,{actor,org,lease},{env=process.env,transport=requestLocalEmbeddings}={}){
  const ctx={actor:typeof actor==='string'?actor:actor?.id,org,operation:'embeddings',env,background:true,lease}
  if(!ctx.actor)throw failure(403,'Требуется доступ редактора.')
  const listed=await listFreeAiRoutes(db,ctx)
  const routes=listed.routes.filter(r=>r.local&&['ollama','llama.cpp'].includes(r.kind))
  let wait,error
  for(const route of routes){
    try{
      const missing=await pending(db,ctx,route,pageBatch)
      if(!missing.length)return {incomplete:false}
      await embed(db,ctx,route,'passage',missing,transport)
      return {incomplete:Boolean((await pending(db,ctx,route,1)).length)}
    }catch(cause){
      if(cause.statusCode===429){
        if(!wait||cause.retryAt&&(!wait.retryAt||cause.retryAt<wait.retryAt))wait=cause
      }else if([502,503].includes(cause.statusCode))error=cause
      else throw cause
    }
  }
  throw wait??error??failure(503,'Для учреждения не подключена локальная векторная модель.')
}