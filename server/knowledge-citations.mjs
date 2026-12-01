import {sql} from 'drizzle-orm'
import {z} from 'zod'

export const knowledgeRef=z.strictObject({
  documentId:z.uuid(),revision:z.number().int().positive(),page:z.number().int().positive()
})

export const externalSourceUrl=z.url({protocol:/^https?$/}).max(2048).refine(value=>{
  const parsed=URL.parse(value)
  return parsed!==null && !parsed.username && !parsed.password
})

const baseSource=z.object({id:z.uuid(),date:z.iso.date(),excerpt:z.string().trim().min(1).max(4000)})
export const materialSource=z.union([
  baseSource.extend({url:externalSourceUrl,snapshotId:z.uuid().optional(),knowledgeRef:z.never().optional()}),
  baseSource.extend({url:z.string().startsWith('/api/organizations/').max(2048),knowledgeRef,snapshotId:z.never().optional()})
])

function fingerprint(source){
  const ref=source.knowledgeRef
  return JSON.stringify([source.id,source.date,source.url,source.excerpt,ref.documentId,ref.revision,ref.page])
}

export async function verifyKnowledgeCitations(tx,org,sources,previous=[]){
  const retained=new Set(previous.filter(s=>s.knowledgeRef).map(fingerprint))
  const checks=[]
  for(const source of sources){
    const ref=source.knowledgeRef
    if(!ref)continue
    const path='/api/organizations/'+encodeURIComponent(org)+'/knowledge-documents/'+ref.documentId+'/revisions/'+ref.revision+'/pages/'+ref.page
    if(source.url!==undefined && source.url!==path)throw Object.assign(new Error('Ссылка на страницу базы знаний относится к другому источнику.'),{statusCode:422})
    if(!retained.has(fingerprint(source)))checks.push({...ref,excerpt:source.excerpt})
  }
  if(!checks.length)return
  const invalid=await tx.execute(sql`SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(checks)}::jsonb)
    AS s("documentId" uuid,revision int,page int,excerpt text) WHERE NOT EXISTS(
      SELECT 1 FROM knowledge_documents d JOIN knowledge_versions v ON v.document_id=d.id AND v.revision=d.revision
      JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.state='clean' AND a.sha256=v.source_hash
      JOIN knowledge_chunks c ON c.document_id=d.id AND c.revision=d.revision AND c.page=s.page
      WHERE d.id=s."documentId" AND d.org_id=${org} AND d.revision=s.revision AND strpos(c.body,s.excerpt)>0
    ) LIMIT 1`)
  if(invalid.rowCount)throw Object.assign(new Error('Страница базы знаний изменилась или недоступна. Снова выберите выдержку в текущей редакции.'),{statusCode:422})
}
