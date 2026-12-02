import {linkArchiveOriginals,registerArchiveOriginals} from './archive-originals.mjs'
import {registerSocialArchive} from './social-archive.mjs'
import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {z} from 'zod'

export const archiveEntry=z.object({externalId:z.string().trim().min(1).max(250),url:z.url({protocol:/^https?$/}).max(2048).nullish(),
  attachments:z.array(z.object({kind:z.string().max(80),name:z.string().max(300).optional(),path:z.string().max(1000).optional()})).max(100).optional(),
  assetIds:z.array(z.uuid()).max(100).optional(),rubric:z.string().trim().max(120).optional(),hashtags:z.array(z.string().trim().min(1).max(150)).max(100).optional(),
  media:z.array(z.url({protocol:/^https?$/}).max(2048)).max(50).optional(),statistics:z.record(z.string().max(80),z.number().nonnegative().finite()).optional(),
  text:z.string().max(50000),publishedAt:z.iso.datetime({offset:true})})
export const archiveBatch=z.object({channel:z.string(),items:z.array(archiveEntry).min(1).max(10000)})
const publicFields=sql`id,channel_id,file_name,total,processed,added,processed-added AS duplicates,state,error,created_at,updated_at`

export async function insertArchiveItems(tx,actor,channel,items){
  const result=await tx.execute(sql`INSERT INTO publication_archive(id,channel_id,external_id,source_url,original_text,published_at,imported_by,metadata)
    SELECT gen_random_uuid(),${channel},entry->>'externalId',entry->>'url',entry->>'text',(entry->>'publishedAt')::timestamptz,${actor},
      jsonb_strip_nulls(jsonb_build_object('rubric',entry->'rubric','hashtags',entry->'hashtags','media',entry->'media','statistics',entry->'statistics','attachments',entry->'attachments'))
    FROM jsonb_array_elements(${JSON.stringify(items)}::jsonb) WITH ORDINALITY AS batch(entry,position)
    ORDER BY entry->>'externalId',position ON CONFLICT(channel_id,external_id) DO NOTHING`)
  await linkArchiveOriginals(tx,channel,items)
  return {added:result.rowCount,duplicates:items.length-result.rowCount}
}

export function registerArchiveImports(app,db,user,requireMaterialEditor,fail){
  registerArchiveOriginals(app,db,user,requireMaterialEditor,fail)
  registerSocialArchive(app,db,user,requireMaterialEditor,fail)
  const path='/api/organizations/:id/archive/import-jobs'
  app.post(path,{bodyLimit:32*1024*1024},async(req,res)=>{
    const actor=await user(req),org=req.params.id
    const {id,channel,fileName,items}=archiveBatch.extend({id:z.uuid(),fileName:z.string().trim().min(1).max(255)}).parse(req.body)
    const hash=createHash('sha256').update(JSON.stringify([channel,items])).digest('hex')
    const job=await db.transaction(async tx=>{
      await requireMaterialEditor(tx,actor,org)
      if(!(await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${org} AND id=${channel} FOR SHARE`)).rowCount)
        fail(422,'Выберите канал организации.')
      const inserted=await tx.execute(sql`INSERT INTO archive_import_jobs(id,org_id,actor_id,channel_id,file_name,request_hash,total)
        VALUES(${id},${org},${actor.id},${channel},${fileName},${hash},${items.length}) ON CONFLICT(id) DO NOTHING RETURNING ${publicFields}`)
      if(!inserted.rowCount){
        const previous=(await tx.execute(sql`SELECT ${publicFields} FROM archive_import_jobs WHERE id=${id}
          AND org_id=${org} AND actor_id=${actor.id} AND request_hash=${hash}`)).rows[0]
        if(!previous)fail(409,'Идентификатор уже использован для другого импорта.')
        return previous
      }
      const parts=[]
      for(let start=0;start<items.length;start+=100)parts.push({start_at:start,items:items.slice(start,start+100)})
      await tx.execute(sql`INSERT INTO archive_import_parts(job_id,start_at,items)
        SELECT ${id},start_at,items FROM jsonb_to_recordset(${JSON.stringify(parts)}::jsonb) AS part(start_at integer,items jsonb)`)
      return inserted.rows[0]
    })
    return res.code(202).send(job)
  })
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await requireMaterialEditor(tx,actor,org)
      return (await tx.execute(sql`SELECT ${publicFields} FROM archive_import_jobs WHERE org_id=${org} AND actor_id=${actor.id}
        ORDER BY (state IN ('queued','running','failed')) DESC,created_at DESC,id LIMIT 50`)).rows
    })
  })
  app.post(path+'/:job',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.job)
    const {action}=z.strictObject({action:z.enum(['cancel','retry'])}).parse(req.body)
    return db.transaction(async tx=>{
      await requireMaterialEditor(tx,actor,org)
      const existing=(await tx.execute(sql`SELECT ${publicFields} FROM archive_import_jobs
        WHERE id=${id} AND org_id=${org} AND actor_id=${actor.id} FOR UPDATE`)).rows[0]
      if(!existing)fail(404,'Импорт недоступен.')
      const target=action==='cancel'?'cancelled':'queued'
      if(existing.state===target)return existing
      if(action==='cancel' && existing.state==='done' || action==='retry' && existing.state!=='failed')fail(409,'Состояние задания изменилось.')
      if(action==='cancel')await tx.execute(sql`DELETE FROM archive_import_parts WHERE job_id=${id}`)
      return (await tx.execute(sql`UPDATE archive_import_jobs SET state=${target},error=NULL,updated_at=now() WHERE id=${id}
        RETURNING ${publicFields}`)).rows[0]
    })
  })
}

async function processPart(db){
  return db.transaction(async tx=>{
    const job=(await tx.execute(sql`SELECT j.* FROM archive_import_jobs j WHERE NOT on_hold AND state IN ('queued','running')
      AND EXISTS(SELECT 1 FROM process_worker_control WHERE singleton AND NOT paused)
      AND EXISTS(SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL)
      ORDER BY priority DESC,updated_at,id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`)).rows[0]
    if(!job)return false
    let reason
    const allowed=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
      JOIN channels c ON c.org_id=m.org_id WHERE m.org_id=${job.org_id} AND u.id=${job.actor_id}
      AND NOT u.disabled AND m.role IN ('admin','editor','approver') AND c.id=${job.channel_id} FOR SHARE OF m,u,c`)
    if(!allowed.rowCount)reason='Доступ к импорту отозван или канал недоступен.'
    else try{
      // Commit the rows and progress together. A restart retries the same part.
      await tx.transaction(async partTx=>{
        const part=(await partTx.execute(sql`SELECT items FROM archive_import_parts WHERE job_id=${job.id} AND start_at=${job.processed}`)).rows[0]
        if(!part)throw new Error('missing import part')
        const result=await insertArchiveItems(partTx,job.actor_id,job.channel_id,part.items)
        const processed=job.processed+part.items.length
        await partTx.execute(sql`DELETE FROM archive_import_parts WHERE job_id=${job.id} AND start_at=${job.processed}`)
        await partTx.execute(sql`UPDATE archive_import_jobs SET processed=${processed},added=added+${result.added},
          state=${processed===job.total?'done':'running'},updated_at=clock_timestamp() WHERE id=${job.id}`)
      })
    }catch{reason='Не удалось записать очередную часть архива. Проверьте доступность базы и повторите импорт с сохранённой позиции.'}
    if(reason)await tx.execute(sql`UPDATE archive_import_jobs SET state='failed',error=${reason},updated_at=now() WHERE id=${job.id}`)
    return true
  })
}

export async function registerArchiveImportWorker(boss,pool){
  const queue='archive-import',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    for(let completed=0;completed<100;completed++)if(!await processPart(db))break
  })
  await boss.schedule(queue,'* * * * *')
  await boss.send(queue,{}, {singletonKey:'startup',singletonSeconds:60})
}
