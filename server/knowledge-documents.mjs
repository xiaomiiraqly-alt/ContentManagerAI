import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {extname,join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {extractKnowledgePages} from './knowledge-extract.mjs'
import {enqueueKnowledgeIndex} from './knowledge-index-worker.mjs'
import {activeDocument,sharedDocument,registerKnowledgePolicy} from './knowledge-policy.mjs'
import {verifiedStream} from './file-digest.mjs'
import {semanticSearch} from './knowledge-semantic.mjs'

const formatOf=name=>extname(name).slice(1).toLowerCase()
const hash=value=>createHash('sha256').update(value).digest('hex')
const formats=new Set(['pdf','docx','xlsx','txt','html','htm'])
const publication=z.strictObject({assetId:z.uuid(),title:z.string().trim().min(1).max(200),
  documentId:z.uuid().optional(),revision:z.number().int().positive().optional()
}).refine(value=>Boolean(value.documentId)===Boolean(value.revision))
function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}

async function member(tx,actor,org,write=false){
  const found=await tx.execute(sql`SELECT role FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND u.id=${actor} AND NOT u.disabled FOR SHARE OF u,m`)
  if(!found.rowCount || (write && !['admin','approver','editor'].includes(found.rows[0].role)))fail(403,'Недостаточно прав для работы с документами организации.')
}
async function cleanAsset(tx,org,id){
  const row=(await tx.execute(sql`SELECT id,name,bytes,sha256,state FROM assets WHERE org_id=${org} AND id=${id} FOR SHARE`)).rows[0]
  if(!row)fail(404,'Файл недоступен.')
  if(row.state!=='clean')fail(409,'Дождитесь проверки файла.')
  if(!formats.has(formatOf(row.name)))fail(422,'Выберите PDF, DOCX, XLSX, TXT или HTML.')
  if(!row.sha256 || row.bytes<=0 || row.bytes>25*1024*1024)fail(422,'Некорректный размер или контрольная сумма оригинала.')
  return row
}

// Paragraphs keep their order and page number. Split long paragraphs at word boundaries.
function chunksOf(pages){
  const chunks=[]
  for(const [index,text] of pages.entries()){
    let part=0,body=''
    const emit=()=>{if(body){chunks.push({page:index+1,part:++part,body,hash:hash(body)});body=''}}
    for(const paragraph of text.replaceAll('\u0000',' ').split(/\n\s*\n/u)){
      for(const token of paragraph.trim().split(/\s+/u)){
        if(!token)continue
        if(body && body.length+token.length+1>1100)emit()
        if(token.length<=1100){body+=body?' '+token:token;continue}
        for(const letter of token){
          if(body.length+letter.length>1100)emit()
          body+=letter
        }
      }
      emit()
    }
  }
  return chunks
}

const currentIndex=sql`FROM knowledge_documents d JOIN knowledge_versions v ON v.document_id=d.id AND v.revision=d.revision
  JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.sha256=v.source_hash AND a.state='clean'`

async function searchText(db,actor,org,q){
  return db.transaction(async tx=>{
    await member(tx,actor,org)
    const result=await tx.execute(sql`WITH matches AS (
      SELECT d.id AS "documentId",d.title,d.revision,v.asset_id AS "assetId",c.page,c.part,
        lower(substring(a.name FROM '[.]([^.]+)$')) AS format,
        ts_rank_cd(c.search_terms,websearch_to_tsquery('russian',${q})) AS weight,
        strpos(lower(c.body),lower(${q})) AS pos,c.body
      ${currentIndex} JOIN knowledge_chunks c ON c.document_id=d.id AND c.revision=d.revision
      WHERE ${activeDocument(org)} AND (c.search_terms @@ websearch_to_tsquery('russian',${q}) OR strpos(lower(c.body),lower(${q}))>0)
    ), pages AS (
      SELECT DISTINCT ON ("documentId",page) * FROM matches
      ORDER BY "documentId",page,(pos>0) DESC,weight DESC,part
    ) SELECT "documentId",title,revision,"assetId",page,format,
        substring(body FROM greatest(1,pos-60) FOR 260) AS snippet
      FROM pages ORDER BY (pos>0) DESC,weight DESC,title,"documentId",page LIMIT 30`)
    return result.rows
  })
}

async function indexDocument(db,actor,org,input,root,extract){
  const original=await db.transaction(async tx=>{
    await member(tx,actor,org,true)
    return cleanAsset(tx,org,input.assetId)
  })
  const bytes=await readFile(join(root,original.id)).catch(()=>fail(409,'Оригинал отсутствует в хранилище.'))
  if(bytes.length!==original.bytes || hash(bytes)!==original.sha256)fail(409,'Контрольная сумма оригинала не совпадает.')
  const pages=await extract(bytes,original.name)
  if(!pages.length || pages.length>500)fail(422,'Документ должен содержать от 1 до 500 страниц или частей.')
  const chunks=chunksOf(pages)
  if(!chunks.length)fail(422,'В документе нет доступного текста для индексации.')
  return db.transaction(async tx=>{
    await member(tx,actor,org,true)
    const asset=await cleanAsset(tx,org,input.assetId)
    if(asset.sha256!==original.sha256 || asset.name!==original.name)fail(409,'Оригинал изменился во время индексации.')
    let id=input.documentId,rev=1
    if(id){
      const doc=(await tx.execute(sql`SELECT id,title,revision FROM knowledge_documents WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!doc)fail(404,'Документ недоступен.')
      const previous=(await tx.execute(sql`SELECT asset_id,source_hash FROM knowledge_versions WHERE document_id=${id} AND revision=${doc.revision}`)).rows[0]
      if(previous.asset_id===asset.id && previous.source_hash===asset.sha256 && input.title===doc.title)return {id,revision:doc.revision}
      if(doc.revision!==input.revision)fail(409,'У документа уже есть новая редакция. Обновите список.')
      rev=doc.revision+1
      await tx.execute(sql`UPDATE knowledge_documents SET revision=${rev},title=${input.title} WHERE id=${id}`)
    }else{
      id=randomUUID()
      const inserted=await tx.execute(sql`INSERT INTO knowledge_documents(id,org_id,title,initial_asset_id,revision)
        VALUES(${id},${org},${input.title},${asset.id},1) ON CONFLICT(org_id,initial_asset_id) DO NOTHING`)
      if(!inserted.rowCount){
        const doc=(await tx.execute(sql`SELECT id,revision FROM knowledge_documents WHERE org_id=${org} AND initial_asset_id=${asset.id} AND title=${input.title} AND revision=1`)).rows[0]
        if(doc)return doc
        fail(409,'Этот оригинал уже использован для документа. Выберите его из списка редакций.')
      }
    }
    await tx.execute(sql`INSERT INTO knowledge_versions(document_id,revision,asset_id,source_hash,page_count,indexed_by,page_tables)
      VALUES(${id},${rev},${asset.id},${asset.sha256},${pages.length},${actor},${JSON.stringify(pages.tables??{})}::jsonb)`)
    await tx.execute(sql`INSERT INTO knowledge_chunks(document_id,revision,page,part,body,body_hash)
      SELECT ${id},${rev},page,part,body,hash FROM jsonb_to_recordset(${JSON.stringify(chunks)}::jsonb) AS x(page int,part int,body text,hash text)`)
    if(rev>1){
      // A passage can still be in use by another current document in this organization.
      await tx.execute(sql`DELETE FROM knowledge_embeddings e
        WHERE e.org_id=${org} AND e.purpose='passage'
        AND EXISTS(SELECT 1 FROM knowledge_chunks old
          WHERE old.document_id=${id} AND old.revision<${rev} AND old.body_hash=e.input_hash)
        AND NOT EXISTS(SELECT 1 FROM knowledge_chunks c JOIN knowledge_documents d
          ON d.id=c.document_id AND d.revision=c.revision
          WHERE d.org_id=e.org_id AND c.body_hash=e.input_hash)`)
      await tx.execute(sql`DELETE FROM knowledge_chunks WHERE document_id=${id} AND revision<${rev}`)
    }
    return {id,revision:rev}
  })
}

function html(value){
  return String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))
}

function renderTables(tables){
  return (tables||[]).map(table=>'<table><caption>'+html(table.caption||'Таблица')+'</caption><tbody>'+table.rows.map(row=>'<tr>'+row.map(cell=>
    '<td'+(cell.colspan>1?' colspan="'+Number(cell.colspan)+'"':'')+(cell.rowspan>1?' rowspan="'+Number(cell.rowspan)+'"':'')+'>'+html(cell.text)+'</td>').join('')+'</tr>').join('')+'</tbody></table>').join('')
}
export function registerKnowledgeDocuments(app,db,user,{root,extract=extractKnowledgePages,semantic=semanticSearch}){
  registerKnowledgePolicy(app,db,user,member)
  const base='/api/organizations/:id/knowledge-documents'
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await member(tx,actor.id,org)
      const documents=(await tx.execute(sql`SELECT d.id,d.title,d.revision,d.org_id AS owner,d.source_date::text AS "sourceDate",d.source_note AS note,d.shared_with AS "sharedWith",d.policy_revision AS "policyRevision",d.valid_until::text AS "validUntil",d.document_state AS state,v.page_count AS pages,a.id AS "assetId",lower(substring(a.name FROM '[.]([^.]+)$')) AS format ${currentIndex}
        WHERE d.org_id=${org} OR ${activeDocument(org)} ORDER BY d.title,d.id`)).rows
      const assets=(await tx.execute(sql`SELECT id,name FROM assets WHERE org_id=${org} AND state='clean' AND sha256 IS NOT NULL
        AND lower(name) ~ '[.](pdf|docx|xlsx|txt|html?)$' ORDER BY name,id`)).rows
      return {documents,assets}
    })
  })
  app.post(base,async(req,res)=>{
    const actor=await user(req),input=publication.parse(req.body)
    try{return await indexDocument(db,actor.id,req.params.id,input,root,extract)}
    catch(error){if(error.statusCode===503)return res.code(503).send({error:error.message});throw error}
  })
  app.get(base+'/:doc/revisions/:rev/pages/:page/original',async(req,res)=>{
    const actor=await user(req),org=req.params.id,doc=z.uuid().parse(req.params.doc)
    const rev=z.coerce.number().int().positive().parse(req.params.rev),page=z.coerce.number().int().positive().parse(req.params.page)
    const row=await db.transaction(async tx=>{
      await member(tx,actor.id,org)
      return (await tx.execute(sql`SELECT a.id,a.name,d.org_id,v.source_hash FROM knowledge_documents d
        JOIN knowledge_versions v ON v.document_id=d.id
        JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.sha256=v.source_hash AND a.state='clean'
        WHERE d.id=${doc} AND ${sharedDocument(org)} AND v.revision=${rev} AND v.page_count>=${page}`)).rows[0]
    })
    if(!row)fail(404,'Оригинал этой редакции недоступен.')
    if(row.org_id!==org){
      const stream=await verifiedStream(join(root,row.id),row.source_hash)
      return res.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
        .header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(row.name).replaceAll("'",'%27')).type('application/octet-stream').send(stream)
    }
    return res.header('Cache-Control','private, no-store').redirect('/api/assets/'+row.id+'/download?sha256='+row.source_hash)
  })
  app.get(base+'/:doc/revisions/:rev/pages/:page',async(req,res)=>{
    const actor=await user(req),org=req.params.id,doc=z.uuid().parse(req.params.doc)
    const rev=z.coerce.number().int().positive().parse(req.params.rev),page=z.coerce.number().int().positive().parse(req.params.page)
    const row=await db.transaction(async tx=>{
      await member(tx,actor.id,org)
      return (await tx.execute(sql`SELECT d.title,d.org_id,a.id AS asset,v.page_tables->${String(page)} AS tables,
        (SELECT string_agg(c.body,E'\n\n' ORDER BY c.part) FROM knowledge_chunks c
         WHERE c.document_id=d.id AND c.revision=d.revision AND c.page=${page}) AS body
        ${currentIndex} WHERE d.id=${doc} AND ${activeDocument(org)} AND d.revision=${rev} AND v.page_count>=${page}`)).rows[0]
    })
    if(!row)fail(404,'Эта редакция недоступна. Повторите поиск по актуальным документам.')
    return res.type('text/html; charset=utf-8').header('Cache-Control','private, no-store')
      .header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'").header('X-Content-Type-Options','nosniff')
      .send('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+html(row.title)+'</title><main><h1>'+html(row.title)+'</h1><p>Редакция '+rev+' · Часть '+page+'</p>'+html(row.body||'В этой части нет текста.').split('\n\n').map(s=>'<p>'+s+'</p>').join('')+renderTables(row.tables)+'<a href="'+(row.org_id===org?'/api/assets/'+row.asset+'/download':html(req.url.split('?')[0])+'/original')+'">Скачать оригинал</a></main></html>')
  })
  app.post('/api/organizations/:id/knowledge-search',async(req,res)=>{
    const actor=await user(req),org=req.params.id
    const {q,mode}=z.strictObject({q:z.string().trim().min(1).max(500),mode:z.enum(['text','semantic','combined']).default('text')}).parse(req.body)
    if(mode==='text')return {rows:await searchText(db,actor.id,org,q)}
    try{
      const answer=await semantic(db,{actor:actor.id,org,q})
      if(answer.incomplete)await enqueueKnowledgeIndex(db,actor,org)
      if(mode==='semantic')return answer
      const lexical=await searchText(db,actor.id,org,q)
      const byPage=new Map()
      for(const list of [lexical,answer.rows])list.forEach((row,index)=>{
        const key=row.documentId+'/'+row.revision+'/'+row.page
        const hit=byPage.get(key)??{row,score:0}
        hit.score+=1/(60+index+1)
        byPage.set(key,hit)
      })
      return {...answer,rows:[...byPage.values()].sort((a,b)=>b.score-a.score).slice(0,30).map(hit=>hit.row)}
    }catch(error){
      if(error.statusCode===429)await enqueueKnowledgeIndex(db,actor,org)
      if([429,502,503].includes(error.statusCode)){
        if(mode==='combined')return {rows:await searchText(db,actor.id,org,q),modeUsed:'text',
          notice:'Показаны совпадения по тексту. '+error.message,retryAt:error.retryAt??null}
        return res.code(error.statusCode).send({error:error.message,retryAt:error.retryAt??null})
      }
      throw error
    }
  })
}
