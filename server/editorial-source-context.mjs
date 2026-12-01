import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {activeDocument} from './knowledge-policy.mjs'

const stableId=key=>{
  const hash=createHash('sha256').update(key).digest('hex')
  return [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')
}
export async function collectEditorialSources(db,input,capacity){
  const words=[...new Set((input.title+' '+input.category+' '+(input.materialContext?.facts??[]).map(f=>f.claim).join(' ')+' '+input.body)
    .toLowerCase().match(/[\p{L}\p{N}]{4,}/gu))].slice(0,24)
  if(!capacity||!words.length)return []
  const org=input.organization,query=words.join(' OR ')
  const rows=(await db.execute(sql`WITH search AS (SELECT websearch_to_tsquery('russian',${query}) AS q), candidates AS (
    SELECT d.id,v.revision,c.page,d.title,left(c.body,1000) AS excerpt,coalesce(d.source_date,v.indexed_at::date)::text AS date,NULL::text AS url,NULL::uuid AS snapshot,
      ts_rank_cd(c.search_terms,search.q) AS score
    FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id AND d.revision=c.revision
    JOIN knowledge_versions v ON v.document_id=d.id AND v.revision=d.revision
    JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.sha256=v.source_hash AND a.state='clean' CROSS JOIN search
    WHERE ${activeDocument(org)} AND c.search_terms @@ search.q
    UNION ALL SELECT e.id,e.revision,0,e.name,left(e.information,1000),e.checked_on::text,e.source_url,NULL::uuid,
      ts_rank_cd(to_tsvector('russian',e.name||' '||e.information),search.q)
    FROM editorial_reference_entries e CROSS JOIN search WHERE e.org_id=${org} AND e.checked_on<=current_date AND (e.valid_until IS NULL OR e.valid_until>=current_date)
      AND to_tsvector('russian',e.name||' '||e.information) @@ search.q
    UNION ALL SELECT s.id,1,0,c.title,left(c.body,1000),s.fetched_at::date::text,s.url,s.id,
      ts_rank_cd(to_tsvector('russian',left(c.body,1000)),search.q)
    FROM (SELECT DISTINCT ON(url) id,url,hash,fetched_at,org_id FROM source_page_snapshots WHERE org_id=${org} ORDER BY url,fetched_at DESC,id DESC) s
    JOIN source_page_contents c ON c.org_id=s.org_id AND c.hash=s.hash CROSS JOIN search
    WHERE to_tsvector('russian',left(c.body,1000)) @@ search.q
  ), best AS (SELECT DISTINCT ON (id,page) * FROM candidates ORDER BY id,page,score DESC,excerpt)
  SELECT * FROM best ORDER BY score DESC,id,page LIMIT 16`)).rows
  const used=new Set((input.evidence??[]).map(e=>e.excerpt))
  return rows.filter(r=>!used.has(r.excerpt)&&used.add(r.excerpt)).slice(0,capacity).map(r=>{
    const ref=r.page?{documentId:r.id,revision:r.revision,page:r.page}:null
    const url=r.url||'/api/organizations/'+encodeURIComponent(org)+'/knowledge-documents/'+r.id+'/revisions/'+r.revision+'/pages/'+r.page
    return {id:stableId(url+r.excerpt),url,excerpt:r.excerpt,date:r.date,...(r.snapshot?{snapshotId:r.snapshot}:{}),...(ref?{knowledgeRef:ref}:{})}
  })
}
