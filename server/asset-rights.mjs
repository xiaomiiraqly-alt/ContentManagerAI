import {sql} from 'drizzle-orm'
import {z} from 'zod'

export const rightsFields=sql`author,source,coalesce(to_char(source_date,'YYYY-MM-DD'),'') AS "sourceDate",terms,verified,revision`
const empty={author:'',source:'',sourceDate:'',terms:'',verified:false,revision:0}
const editableRoles=['editor','approver','admin']
const input=z.strictObject({author:z.string().trim().max(500),source:z.string().trim().max(2048),
  sourceDate:z.union([z.iso.date(),z.literal('')]),terms:z.string().trim().max(4000),verified:z.boolean(),
  revision:z.number().int().min(0).max(2147483646)})
  .refine(row=>!row.verified || (row.author && row.source && row.terms),'Для проверки укажите автора, источник и условия использования')

export function registerAssetRights(app,db,user,fail){
  const path='/api/assets/:id/rights'
  async function access(tx,id,actor,writing){
    const row=(await tx.execute(sql`SELECT m.role FROM assets a JOIN memberships m ON m.org_id=a.org_id
      JOIN users u ON u.id=m.user_id WHERE a.id=${id} AND u.id=${actor.id} AND NOT u.disabled
      ${writing?sql`FOR UPDATE OF a FOR SHARE OF m,u`:sql``}`)).rows[0]
    if(!row)fail(404,'Оригинал недоступен.')
    const editable=editableRoles.includes(row.role)
    if(writing && !editable)fail(403,'Недостаточно прав для изменения сведений об оригинале.')
    return editable
  }
  app.get(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const editable=await access(db,id,actor,false)
    const row=(await db.execute(sql`SELECT ${rightsFields} FROM asset_rights_versions WHERE asset_id=${id} ORDER BY revision DESC LIMIT 1`)).rows[0]
    return {...(row??empty),editable}
  })
  app.put(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const parsed=input.safeParse(req.body)
    if(!parsed.success)fail(422,'Проверьте автора, источник, дату и условия использования.')
    const value=parsed.data
    return db.transaction(async tx=>{
      await access(tx,id,actor,true)
      const current=(await tx.execute(sql`SELECT revision FROM asset_rights_versions WHERE asset_id=${id} ORDER BY revision DESC LIMIT 1`)).rows[0]
      if(Number(current?.revision??0)!==value.revision)fail(409,'Сведения об оригинале изменились. Сравните с последней версией.')
      const stored=await tx.execute(sql`INSERT INTO asset_rights_versions(asset_id,revision,author,source,source_date,terms,verified,updated_by)
        VALUES(${id},${value.revision+1},${value.author},${value.source},nullif(${value.sourceDate},'')::date,${value.terms},${value.verified},${actor.id})
        RETURNING ${rightsFields}`)
      return {...stored.rows[0],editable:true}
    })
  })
}
