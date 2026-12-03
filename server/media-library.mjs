import {registerPublicationCopies} from './publication-copy.mjs'
import {registerPhotoAnalysis} from './photo-analysis.mjs'
import {registerVisualLayouts} from './visual-layout.mjs'
import {registerMediaPreview} from './media-preview.mjs'
import {registerYandexDisk} from './yandex-disk.mjs'
import {resolve} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const label=z.string().trim().min(1).max(80)
const labelList=z.array(label).max(30).transform(values=>[...new Set(values)])
const metadata=z.strictObject({folder:z.string().trim().max(180),collections:labelList,tags:labelList,
  revision:z.number().int().nonnegative().max(2147483646)})
const filters=z.object({q:z.string().trim().max(200).default(''),folder:z.string().max(180).optional(),
  origin:z.enum(['external','generated','documentary','unspecified']).optional(),collection:label.optional(),tag:label.optional(),page:z.coerce.number().int().nonnegative().max(100000).default(0)})
const pageSize=30

export function registerMediaLibrary(app,db,user,fail,{root=resolve(process.env.FILE_ROOT || './var/private'),fetcher=fetch}={}){
  registerPublicationCopies(app,db,user,fail,root)
  registerPhotoAnalysis(app,db,user,fail,root)
  registerVisualLayouts(app,db,user,fail,root)
  registerMediaPreview(app,db,user,fail,root)
  const base='/api/organizations/:id/media-library'
  async function member(tx,org,actor,write=false){
    const row=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.org_id=${org} AND m.user_id=${actor.id} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
    if(!row)fail(403,'Нет доступа к медиатеке организации.')
    const editable=['admin','approver','editor'].includes(row.role)
    if(write && !editable)fail(403,'Недостаточно прав для изменения медиатеки.')
    return editable
  }
  registerYandexDisk(app,db,user,member,root,fetcher)
  app.get(base,async req=>{
    const org=req.params.id, actor=await user(req), query=filters.parse(req.query)
    return db.transaction(async tx=>{
      const editable=await member(tx,org,actor)
      const result=await tx.execute(sql`SELECT id,name,bytes,state,origin,folder,collections,tags,catalog_revision AS revision
        FROM assets WHERE org_id=${org}
        ${query.origin?sql`AND origin=${query.origin}`:sql``}
        AND (${query.q}='' OR strpos(lower(name),lower(${query.q}))>0)
        ${query.folder!==undefined?sql`AND folder=${query.folder}`:sql``}
        ${query.collection?sql`AND ${query.collection}=ANY(collections)`:sql``}
        ${query.tag?sql`AND ${query.tag}=ANY(tags)`:sql``}
        ORDER BY lower(name),id LIMIT ${pageSize+1} OFFSET ${query.page*pageSize}`)
      return {editable,rows:result.rows.slice(0,pageSize),hasMore:result.rows.length>pageSize}
    })
  })
  app.get(base+'/:asset',async req=>{
    const org=req.params.id,id=z.uuid().parse(req.params.asset),actor=await user(req)
    return db.transaction(async tx=>{
      const editable=await member(tx,org,actor)
      const row=(await tx.execute(sql`SELECT id,name,bytes,state,origin,folder,collections,tags,catalog_revision AS revision
        FROM assets WHERE org_id=${org} AND id=${id}`)).rows[0]
      if(!row)fail(404,'Файл отсутствует в этой организации.')
      return {asset:row,editable}
    })
  })
  app.post(base+'/:asset/generated',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.asset)
    return db.transaction(async tx=>{
      await member(tx,org,actor,true)
      const row=(await tx.execute(sql`UPDATE assets SET origin='generated',origin_confirmed_by=${actor.id},catalog_revision=catalog_revision+1
        WHERE id=${id} AND org_id=${org} AND state='clean' AND NOT visual_composite AND source_asset_id IS NULL
          AND origin IN ('unspecified','external','generated')
          AND NOT EXISTS(SELECT 1 FROM assets derived WHERE derived.source_asset_id=${id})
          AND NOT EXISTS(SELECT 1 FROM visual_asset_sources used WHERE used.source_id=${id}) RETURNING id,origin`)).rows[0]
      if(!row)fail(409,'Происхождение доступно для первичного оригинала до создания производных.')
      return row
    })
  })
  app.post(base+'/:asset/documentary',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.asset)
    return db.transaction(async tx=>{
      await member(tx,org,actor,true)
      const row=(await tx.execute(sql`SELECT state,origin,source_asset_id,visual_composite FROM assets WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!row || row.state!=='clean' || !['external','unspecified','documentary'].includes(row.origin) || row.source_asset_id || row.visual_composite)fail(409,'Подтверждение допустимо для проверенного первичного оригинала.')
      const rights=(await tx.execute(sql`SELECT verified FROM asset_rights_versions WHERE asset_id=${id} ORDER BY revision DESC LIMIT 1`)).rows[0]
      if(!rights?.verified)fail(409,'Сначала проверьте автора, источник и условия использования.')
      await tx.execute(sql`UPDATE assets SET origin='documentary',origin_confirmed_by=${actor.id},catalog_revision=catalog_revision+1 WHERE id=${id}`)
      return {id,origin:'documentary'}
    })
  })
  app.put(base+'/:asset',async req=>{
    const org=req.params.id,id=z.uuid().parse(req.params.asset),actor=await user(req),v=metadata.parse(req.body)
    return db.transaction(async tx=>{
      await member(tx,org,actor,true)
      const asset=(await tx.execute(sql`SELECT catalog_revision FROM assets WHERE id=${id} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!asset)fail(404,'Файл отсутствует в этой организации.')
      if(asset.catalog_revision!==v.revision)fail(409,'Сведения изменились. Обновите список перед сохранением.')
      return (await tx.execute(sql`UPDATE assets SET folder=${v.folder},
        collections=ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(v.collections)}::jsonb)),
        tags=ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(v.tags)}::jsonb)),catalog_revision=catalog_revision+1
        WHERE id=${id} RETURNING id,name,bytes,state,folder,collections,tags,catalog_revision AS revision`)).rows[0]
    })
  })
  app.get(base+'/:asset/uses',async req=>{
    const org=req.params.id,id=z.uuid().parse(req.params.asset),actor=await user(req),{page}=filters.parse(req.query)
    return db.transaction(async tx=>{
      await member(tx,org,actor)
      if(!(await tx.execute(sql`SELECT id FROM assets WHERE id=${id} AND org_id=${org}`)).rowCount)fail(404,'Файл отсутствует в этой организации.')
      const result=await tx.execute(sql`SELECT h.material_id AS "materialId",h.revision,h.title,h.kind,h.recorded_at AS "recordedAt",
        EXISTS(SELECT 1 FROM materials m WHERE m.id=h.material_id AND m.org_id=${org}) AS accessible
        FROM asset_material_uses h WHERE h.asset_id=${id}
        ORDER BY h.recorded_at DESC NULLS LAST,h.material_id,h.revision DESC,h.kind LIMIT ${pageSize+1} OFFSET ${page*pageSize}`)
      return {rows:result.rows.slice(0,pageSize),hasMore:result.rows.length>pageSize}
    })
  })
}
