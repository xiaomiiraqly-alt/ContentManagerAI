import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {readPublicHttps} from './read-public-feed.mjs'
import {extractSourcePage} from './source-pages.mjs'
import {intakeZipParts} from './knowledge-extract.mjs'

export function registerEvidence(app,db,user,access,fail,env=process.env,read=readPublicHttps){
 const path='/api/organizations/:org/intake-tracking/:id/evidence'
 app.post(path,async req=>{
  const org=req.params.org,id=z.uuid().parse(req.params.id),actor=await user(req)
  const sources=await db.transaction(async tx=>{await access(tx,actor,org,true)
    const row=(await tx.execute(sql`SELECT content,revision FROM materials WHERE org_id=${org} AND id=${id} AND content->>'intake'='true'`)).rows[0]
    if(!row)fail(404,'Заявка недоступна.')
    const assets=(await tx.execute(sql`SELECT id,name FROM assets WHERE org_id=${org} AND state='clean' AND
      ${JSON.stringify(row.content.intakeAssetIds??[])}::jsonb ? id::text AND lower(name) LIKE '%.zip' ORDER BY id`)).rows
    return {assets,url:row.content.intakeDetails?.reference,revision:row.revision}
  })
  const evidence=[]
  if(sources.url){
    const page=extractSourcePage(await read(sources.url,{maxBytes:1024*1024,accept:'text/html,text/plain'}))
    evidence.push({origin:sources.url,label:page.title||sources.url,text:page.text.slice(0,8000)})
  }
  for(const a of sources.assets){
    const entries=intakeZipParts(await readFile(join(resolve(env.FILE_ROOT||'./var/private'),a.id)))
    for(const entry of entries)evidence.push({origin:a.id+'/'+entry.name,label:entry.name,text:entry.text})
  }
  return db.transaction(async tx=>{await access(tx,actor,org,true)
    if(!(await tx.execute(sql`SELECT 1 FROM materials WHERE id=${id} AND org_id=${org} AND revision=${sources.revision} FOR UPDATE`)).rowCount)fail(409,'Заявка изменилась.')
    await tx.execute(sql`DELETE FROM intake_evidence WHERE material_id=${id}`)
    for(const e of evidence)await tx.execute(sql`INSERT INTO intake_evidence(material_id,origin,label,excerpt) VALUES(${id},${e.origin},${e.label},${e.text})`)
    return {sources:evidence.map(e=>e.label)}
  })
 })
 app.post('/api/organizations/:org/intake-tracking/:id/merge',async req=>{
  const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id),child=z.uuid().parse(req.body?.child)
  if(id===child)fail(422,'Выберите другую заявку.')
  return db.transaction(async tx=>{await access(tx,actor,org,true)
   await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org} FOR UPDATE`)
   const inputs=(await tx.execute(sql`SELECT id,content FROM materials WHERE (id=${id} OR id=${child}) AND org_id=${org}
     AND content->>'intake'='true' ORDER BY id FOR UPDATE`)).rows
   if(inputs.length!==2)fail(404,'Одна из заявок недоступна.')
   const related=(await tx.execute(sql`SELECT * FROM intake_merges WHERE child_id IN (${id},${child}) OR canonical_id=${child}`)).rows
   if(related.some(r=>r.child_id===child && r.canonical_id===id))return {id}
   if(related.length)fail(409,'Одна из заявок уже объединена с другой группой.')
   await tx.execute(sql`INSERT INTO intake_merges(child_id,canonical_id,actor) VALUES(${child},${id},${actor.id})`)
   await tx.execute(sql`UPDATE materials SET revision=revision+1 WHERE id=${id}`)
   return {id}
  })
 })
}
