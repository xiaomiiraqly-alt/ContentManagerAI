import {sql} from 'drizzle-orm'
import {z} from 'zod'

import ipaddr from 'ipaddr.js'

function publicSource(value){
  if(!value)return null
  try{
    const url=new URL(value)
    const host=url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'')
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null
    if(ipaddr.isValid(host)){
      const ip=ipaddr.parse(host)
      if(ip.range()!=='unicast'||(ip.kind()==='ipv6'&&!ip.match(ipaddr.parse('2000::'),3)))return null
    }else if(!host.includes('.')||/(?:^|\.)(?:local|localhost|internal|onion|lan|home\.arpa)$/.test(host))return null
    if([...url.searchParams.keys()].some(key=>/token|secret|credential|password|signature|api.?key|^key$|^sig$|^auth$/i.test(key)))return null
    url.hash=''
    return url.href
  }catch{return null}
}

export function registerGlobalSearch(app,db,user,fail){
  const filters=z.object({
    q:z.string().trim().min(1).max(160),organization:z.string().min(1).max(120).default('all'),
    type:z.enum(['all','publication','idea','document','media','event']).default('all'),
    page:z.coerce.number().int().min(0).max(10000).default(0)
  })
  app.get('/api/search',async req=>{
    const actor=await user(req)
    const parsed=filters.safeParse(req.query)
    if(!parsed.success)fail(422,'Введите поисковый запрос длиной до 160 символов и проверьте фильтры')
    const {q,organization,type,page}=parsed.data
    const result=await db.execute(sql`WITH visible AS (
      SELECT m.org_id FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.user_id=${actor.id} AND NOT u.disabled AND (${organization}='all' OR m.org_id=${organization})
    ), library(id,type,title,org,body,day,material_id,asset_id,source_url) AS (
      SELECT m.id::text,CASE WHEN m.planned_on IS NULL AND m.content->>'status'='draft' THEN 'idea' ELSE 'publication' END,
        m.title,m.org_id,concat_ws(E'\n',m.body,m.content->>'tag',m.content->>'editorialBrief',
          (SELECT string_agg(value,E'\n' ORDER BY key) FROM jsonb_each_text(
            CASE WHEN jsonb_typeof(m.content->'versions')='object' THEN m.content->'versions' ELSE '{}'::jsonb END))),
        m.planned_on,m.id,NULL::uuid,NULL::text FROM materials m JOIN visible v ON v.org_id=m.org_id
      UNION ALL
      SELECT 'archive/'||a.id,'publication',left(a.original_text,100),c.org_id,a.original_text,
        (a.published_at AT TIME ZONE 'Europe/Moscow')::date,NULL,NULL,a.source_url
        FROM publication_archive a JOIN channels c ON c.id=a.channel_id JOIN visible v ON v.org_id=c.org_id
      UNION ALL
      SELECT 'source/'||m.id||'/'||s.number,'document','Источник · '||m.title,m.org_id,s.source->>'excerpt',m.planned_on,m.id,NULL,NULL
        FROM materials m JOIN visible v ON v.org_id=m.org_id CROSS JOIN LATERAL
        jsonb_array_elements(CASE WHEN jsonb_typeof(m.content->'sources')='array' THEN m.content->'sources' ELSE '[]'::jsonb END)
        WITH ORDINALITY AS s(source,number) WHERE coalesce(s.source->>'excerpt','')<>''
      UNION ALL
      SELECT a.id::text,CASE WHEN lower(a.name) ~ '[.](jpe?g|jfif|png|gif|webp|bmp|heic|heif|avif|tiff?|svg|mp4|mov|mkv|avi|webm|m4v|mp3|wav|flac|ogg|oga|m4a|aac|opus)$'
        THEN 'media' ELSE 'document' END,a.name,a.org_id,concat_ws(E'\n',ocr.recognized_text,t.transcript,rights.author,rights.source,rights.terms),NULL,NULL,a.id,NULL
        FROM assets a JOIN visible v ON v.org_id=a.org_id LEFT JOIN asset_ocr ocr ON ocr.asset_id=a.id AND ocr.source_hash=a.sha256
        LEFT JOIN asset_transcripts t ON t.asset_id=a.id AND t.source_hash=a.sha256
        LEFT JOIN LATERAL (SELECT r.author,r.source,r.terms FROM asset_rights_versions r
          WHERE r.asset_id=a.id ORDER BY r.revision DESC LIMIT 1) rights ON true
        WHERE a.state='clean'
      UNION ALL
      SELECT 'event/'||e.id,'event',e.title,m.org_id,e.shared_fact,e.event_date,m.id,NULL,NULL
        FROM editorial_events e JOIN materials m ON m.event_id=e.id JOIN visible v ON v.org_id=m.org_id
      UNION ALL
      SELECT 'ecology/'||e.id,'event',e.title,e.org_id,e.source_excerpt,e.event_date,m.id,NULL,e.source_url
        FROM ecology_dates e JOIN visible v ON v.org_id=e.org_id LEFT JOIN materials m ON m.id=e.material_id AND m.org_id=e.org_id
      UNION ALL
      SELECT 'feed/'||f.id,'event',f.title,f.org_id,concat_ws(E'\n',fs.title,f.source_excerpt),(coalesce(f.published_at,f.discovered_at) AT TIME ZONE 'Europe/Moscow')::date,m.id,NULL,f.article_url
        FROM feed_candidates f JOIN visible v ON v.org_id=f.org_id JOIN feed_sources fs ON fs.org_id=f.org_id AND fs.url=f.feed_url
        LEFT JOIN materials m ON m.id=f.material_id AND m.org_id=f.org_id WHERE f.decision IN ('pending','accepted')
    ), document_pages AS (
      SELECT DISTINCT ON (d.id,c.page) d.id,d.org_id,d.title,d.revision,c.page,c.body
        FROM visible v JOIN knowledge_documents d ON d.org_id=v.org_id
        JOIN knowledge_versions k ON k.document_id=d.id AND k.revision=d.revision
        JOIN assets a ON a.id=k.asset_id AND a.org_id=v.org_id AND a.sha256=k.source_hash AND a.state='clean'
        JOIN knowledge_chunks c ON c.document_id=d.id AND c.revision=d.revision
        WHERE ${type} IN ('all','document') AND (
          strpos(lower(c.body),lower(${q}))>0 OR (c.page=1 AND strpos(lower(d.title),lower(${q}))>0))
        ORDER BY d.id,c.page,(strpos(lower(c.body),lower(${q}))>0) DESC,c.part
    ), records AS (
      SELECT library.*,NULL::jsonb AS "knowledgeRef",CASE WHEN id LIKE 'event/%' THEN split_part(id,'/',2) END AS "eventId",
        (id LIKE 'event/%') AS "legacyEvent" FROM library
      UNION ALL
      SELECT 'knowledge/'||id||'/'||revision||'/'||page,'document',title,org_id,body,NULL,NULL,NULL,NULL,
        jsonb_build_object('documentId',id,'revision',revision,'page',page),NULL,false FROM document_pages
      UNION ALL
      SELECT 'production/'||e.id,'event',e.title,e.org_id,concat_ws(E'\n',e.description,
        (SELECT string_agg(concat_ws(E'\n',f.claim,f.excerpt),E'\n' ORDER BY f.ordinal,f.id)
         FROM production_event_facts f WHERE f.event_id=e.id)),e.event_date,NULL,NULL,NULL,NULL,e.id::text,false
        FROM production_events e JOIN visible v ON v.org_id=e.org_id WHERE ${type} IN ('all','event')
    ), hits AS (
      SELECT *,strpos(lower(title),lower(${q})) AS title_pos,strpos(lower(body),lower(${q})) AS body_pos
      FROM records WHERE (${type}='all' OR type=${type})
    ), excerpts AS (
      SELECT *,CASE WHEN body_pos>0 THEN body ELSE title END AS excerpt,
        greatest(1,CASE WHEN body_pos>0 THEN body_pos ELSE title_pos END-48) AS start_pos
      FROM hits WHERE title_pos>0 OR body_pos>0
    )
    SELECT id,type,title,org,day::text AS date,material_id AS "materialId",asset_id AS "assetId",source_url,"knowledgeRef","eventId","legacyEvent",
      concat(CASE WHEN start_pos>1 THEN '…' END,substring(excerpt FROM start_pos FOR 240),
        CASE WHEN start_pos+239<char_length(excerpt) THEN '…' END) AS snippet
    FROM excerpts ORDER BY (lower(title)=lower(${q})) DESC,(title_pos>0) DESC,day DESC NULLS LAST,type,org,id
    LIMIT 31 OFFSET ${page*30}`)
    const rows=result.rows.slice(0,30).map(({source_url,...row})=>({...row,sourceUrl:row.materialId||row.assetId?null:publicSource(source_url)}))
    return {rows,hasMore:result.rows.length>30}
  })
}
