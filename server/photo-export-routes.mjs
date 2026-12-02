import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const visibleFields=sql`j.id,j.settings,j.state,j.error,j.updated_at AS "updatedAt",
  CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('id',v.id,'name',v.name,'width',v.width,
    'height',v.height,'format',v.format,'bytes',octet_length(v.content)) END AS variant`

export function registerPhotoExportJobs(app,db,user,fail,settingsSchema){
  const base='/api/assets/:id/photo-variants/jobs'
  async function authorized(tx,req,actor,write){
    const id=z.uuid().parse(req.params.id)
    const source=(await tx.execute(sql`SELECT a.id,a.sha256,a.bytes,a.state,m.role FROM assets a
      JOIN memberships m ON m.org_id=a.org_id JOIN users u ON u.id=m.user_id AND NOT u.disabled
      WHERE a.id=${id} AND u.id=${actor.id} ${write?sql`FOR SHARE OF a,m,u`:sql``}`)).rows[0]
    if(!source)fail(404,'Фотография недоступна.')
    if(write && !['editor','approver','admin'].includes(source.role))fail(403,'Недостаточно прав для экспорта.')
    return source
  }
  app.get(base,async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      const a=await authorized(tx,req,actor,false)
      return (await tx.execute(sql`SELECT ${visibleFields} FROM photo_export_jobs j
        LEFT JOIN asset_photo_variants v ON v.id=j.variant_id AND v.source_id=j.asset_id
          AND v.source_hash=${a.sha256} AND ${a.state}='clean'
        WHERE j.asset_id=${a.id} ORDER BY j.created_at DESC,j.id DESC`)).rows
    })
  })
  app.post(base,async(req,res)=>{
    const actor=await user(req),settings=settingsSchema.parse(req.body),config=JSON.stringify(settings)
    const result=await db.transaction(async tx=>{
      const a=await authorized(tx,req,actor,true)
      if(a.state!=='clean')fail(409,'Дождитесь проверки безопасности оригинала.')
      if(!a.sha256 || a.bytes<=0 || a.bytes>20*1024*1024)fail(422,'Размер оригинала не подходит для подготовки копии.')
      return (await tx.execute(sql`INSERT INTO photo_export_jobs AS j(id,asset_id,source_hash,settings,requested_by)
        VALUES(${randomUUID()},${a.id},${a.sha256},${config}::jsonb,${actor.id})
        ON CONFLICT(asset_id,source_hash,settings,renderer_version) DO UPDATE SET asset_id=excluded.asset_id
        RETURNING j.id,j.state`)).rows[0]
    })
    return res.code(['queued','running'].includes(result.state)?202:200).send(result)
  })
  for(const action of ['cancel','retry']){
    app.post(base+'/:job/'+action,async req=>{
      const actor=await user(req),id=z.uuid().parse(req.params.job)
      return db.transaction(async tx=>{
        const a=await authorized(tx,req,actor,true)
        const job=(await tx.execute(sql`SELECT id,state,source_hash FROM photo_export_jobs WHERE id=${id} AND asset_id=${a.id} FOR UPDATE`)).rows[0]
        if(!job)fail(404,'Экспорт недоступен.')
        if(action==='cancel'){
          if(job.state==='cancelled')return {id,state:'cancelled'}
          if(job.state!=='queued')fail(409,'Экспорт уже начался или завершён.')
          await tx.execute(sql`UPDATE photo_export_jobs SET state='cancelled',updated_at=now() WHERE id=${id}`)
          return {id,state:'cancelled'}
        }
        if(a.state!=='clean' || a.sha256!==job.source_hash)fail(409,'Исходная фотография изменилась или недоступна.')
        if(['queued','running','ready'].includes(job.state))return {id,state:job.state}
        await tx.execute(sql`UPDATE photo_export_jobs SET state='queued',error=NULL,requested_by=${actor.id},updated_at=now() WHERE id=${id}`)
        return {id,state:'queued'}
      })
    })
  }
}
