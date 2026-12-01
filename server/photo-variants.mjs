import {randomUUID,createHash} from 'node:crypto'
import {link,readFile,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {renderPhotoVariant} from './render-photo-variant.mjs'
import {registerPhotoExportJobs} from './photo-export-routes.mjs'

const settingsSchema=z.strictObject({width:z.number().int().min(1).max(4096),height:z.number().int().min(1).max(4096),
  fit:z.enum(['cover','contain']),position:z.enum(['centre','north','south','east','west']),format:z.enum(['jpeg','png','webp']),
  quality:z.number().int().min(1).max(100)}).refine(s=>s.width*s.height<=12000000)
const digest=data=>createHash('sha256').update(data).digest('hex')
const fields=sql`id,name,width,height,format,octet_length(content) AS bytes`

export async function readPhotoSource(tx,id,actor,writing,root,fail){
  const row=(await tx.execute(sql`SELECT a.*,m.role FROM assets a JOIN memberships m ON m.org_id=a.org_id
    JOIN users u ON u.id=m.user_id WHERE a.id=${id} AND u.id=${actor.id} AND NOT u.disabled
    ${writing?sql`FOR UPDATE OF a`:sql`FOR SHARE OF a`} FOR SHARE OF m,u`)).rows[0]
  if(!row)fail(404,'Оригинал недоступен.')
  if(writing && !['editor','approver','admin'].includes(row.role))fail(403,'Недостаточно прав для подготовки копии.')
  if(row.state!=='clean')fail(409,'Дождитесь проверки безопасности оригинала.')
  if(!row.sha256 || row.bytes<=0 || row.bytes>20*1024*1024)fail(422,'Размер оригинала не подходит для подготовки копии.')
  const bytes=await readFile(join(root,id)).catch(()=>fail(409,'Файл оригинала недоступен.'))
  if(bytes.length!==row.bytes || digest(bytes)!==row.sha256)fail(409,'Содержимое оригинала изменилось.')
  return {row,bytes}
}

export async function preparePhotoVariant(tx,row,bytes,settings,render,fail){
  const id=row.id
  const config=JSON.stringify(settings)
  const cached=await tx.execute(sql`SELECT ${fields} FROM asset_photo_variants WHERE source_id=${id}
    AND source_hash=${row.sha256} AND settings=${config}::jsonb AND renderer_version=1`)
  if(cached.rowCount)return {...cached.rows[0],fromCache:true}
  const output=await render(bytes,settings)
  if(!output.bytes?.length || output.bytes.length>20*1024*1024)fail(422,'Копия превышает допустимый размер файла.')
  const name=row.name.replace(/\.[^.]*$/,'').slice(0,160)+'-'+settings.width+'x'+settings.height+'.'+output.extension
  const result=await tx.execute(sql`INSERT INTO asset_photo_variants(id,source_id,source_hash,settings,renderer_version,format,mime,name,width,height,output_hash,content)
    VALUES(${randomUUID()},${id},${row.sha256},${config}::jsonb,1,${settings.format},${output.mime},${name},${output.width},${output.height},${digest(output.bytes)},${output.bytes})
    RETURNING ${fields}`)
  return {...result.rows[0],fromCache:false}
}

export function registerPhotoVariants(app,db,user,fail,{root,render=renderPhotoVariant}){
  registerPhotoExportJobs(app,db,user,fail,settingsSchema)
  const base='/api/assets/:id/photo-variants'
  const source=(tx,id,actor,writing)=>readPhotoSource(tx,id,actor,writing,root,fail)
  app.get('/api/assets/:id/photo-preview',async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const preview=await db.transaction(async tx=>{
      const copy=await source(tx,id,actor,false)
      const row=(await tx.execute(sql`SELECT v.id,v.source_id FROM asset_photo_variant_attachments x
        JOIN asset_photo_variants v ON v.id=x.variant_id WHERE x.asset_id=${id}`)).rows[0]
      if(!row)fail(404,'Копия недоступна.')
      const original=await source(tx,row.source_id,actor,false)
      const item=await getVariant(tx,row.id,original.row,fail)
      if(copy.row.sha256!==item.output_hash)fail(409,'Контрольная сумма копии изменилась.')
      return item
    })
    return res.type(preview.mime).header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff').send(preview.content)
  })
  app.post(base,async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),settings=settingsSchema.parse(req.body)
    return db.transaction(async tx=>{
      const {row,bytes}=await source(tx,id,actor,true)
      return preparePhotoVariant(tx,row,bytes,settings,render,fail)
    }).catch(error=>{
      if(error.statusCode===503)return res.code(503).send({error:'Sharp недоступен на сервере. Серверная копия не создана.'})
      throw error
    })
  })
  app.get(base+'/:variant/download',async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),variant=z.uuid().parse(req.params.variant)
    const item=await db.transaction(async tx=>getVariant(tx,variant,(await source(tx,id,actor,false)).row,fail))
    return res.type(item.mime).header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
      .header('Content-Disposition',"inline; filename*=UTF-8''"+encodeURIComponent(item.name)).send(item.content)
  })
  app.post(base+'/:variant/attach',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),variant=z.uuid().parse(req.params.variant)
    const {channel}=z.strictObject({channel:z.string().min(1).max(64)}).parse(req.body)
    return db.transaction(tx=>attachPhotoCopy(tx,id,variant,channel,actor,root,fail))
  })
}

  async function getVariant(tx,id,original,fail){
    const item=(await tx.execute(sql`SELECT * FROM asset_photo_variants WHERE id=${id} AND source_id=${original.id} AND source_hash=${original.sha256}`)).rows[0]
    if(!item)fail(404,'Копия недоступна.')
    if(digest(item.content)!==item.output_hash)fail(409,'Повреждена копия фотографии.')
    return item
  }

export async function attachPhotoCopy(tx,id,variant,channel,actor,root,fail){
  const source=(tx,id,actor,write)=>readPhotoSource(tx,id,actor,write,root,fail)
      const {row}=await source(tx,id,actor,true)
      const item=await getVariant(tx,variant,row,fail)
      if(!(await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${row.org_id} AND platform=${channel}`)).rowCount)fail(422,'Площадка недоступна учреждению.')
      const existing=(await tx.execute(sql`SELECT a.id,a.name FROM asset_photo_variant_attachments x JOIN assets a ON a.id=x.asset_id
        WHERE x.variant_id=${variant} AND x.channel=${channel}`)).rows[0]
      if(existing){
        const copy=await source(tx,existing.id,actor,false)
        if(copy.row.sha256!==item.output_hash)fail(409,'Контрольная сумма копии изменилась.')
        return existing
      }
      // Stable private path permits recovery after interruption between filesystem publication and database commit.
      const hash=digest(variant+'|'+channel)
      const fileId=hash.slice(0,8)+'-'+hash.slice(8,12)+'-4'+hash.slice(13,16)+'-a'+hash.slice(17,20)+'-'+hash.slice(20,32)
      await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,state,sha256,origin,source_asset_id) SELECT ${fileId},${row.org_id},${item.name},${item.content.length},'clean',${item.output_hash},origin,id FROM assets WHERE id=${id}`)
      const rights=(await tx.execute(sql`SELECT * FROM asset_rights_versions WHERE asset_id=${id} ORDER BY revision DESC LIMIT 1`)).rows[0]
      if(rights)await tx.execute(sql`INSERT INTO asset_rights_versions(asset_id,revision,author,source,source_date,terms,verified,updated_by)
        SELECT ${fileId},1,author,source,source_date,terms,false,${actor.id} FROM asset_rights_versions WHERE asset_id=${id} AND revision=${rights.revision}`)
      await tx.execute(sql`INSERT INTO asset_photo_variant_attachments(variant_id,channel,asset_id,source_rights_revision) VALUES(${variant},${channel},${fileId},${rights?.revision??null})`)
      const path=join(root,fileId),temp=path+'.'+randomUUID()+'.part'
      try{
        await writeFile(temp,item.content,{flag:'wx',mode:0o600})
        try{await link(temp,path)}catch(e){if(e.code!=='EEXIST')throw e;if(digest(await readFile(path))!==item.output_hash)fail(409,'Повреждён файл копии.')}
      }finally{await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e})}
      return {id:fileId,name:item.name}
}
