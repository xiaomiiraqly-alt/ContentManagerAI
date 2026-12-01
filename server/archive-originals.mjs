import {sql} from 'drizzle-orm'
import {z} from 'zod'
export async function linkArchiveOriginals(tx,channel,items){
  const wanted=items.flatMap(item=>(item.assetIds??[]).map(asset_id=>({asset_id,external_id:item.externalId})))
  if(!wanted.length)return
  const input=sql`jsonb_to_recordset(${JSON.stringify(wanted)}::jsonb) AS w(asset_id uuid,external_id text)`
  const allowed=await tx.execute(sql`SELECT 1 FROM ${input} JOIN publication_archive a ON a.channel_id=${channel} AND a.external_id=w.external_id
    JOIN channels c ON c.id=a.channel_id JOIN assets f ON f.id=w.asset_id AND f.org_id=c.org_id FOR SHARE OF f`)
  if(allowed.rowCount!==wanted.length)throw Object.assign(new Error('Вложение недоступно учреждению архива.'),{statusCode:422})
  await tx.execute(sql`INSERT INTO archive_media_assets(archive_id,asset_id)
    SELECT a.id,w.asset_id FROM ${input} JOIN publication_archive a ON a.channel_id=${channel} AND a.external_id=w.external_id ON CONFLICT DO NOTHING`)
}
export function registerArchiveOriginals(app,db,user,editor,fail){
  const path='/api/organizations/:id/archive/:archive/originals'
  app.get(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.archive)
    return (await db.execute(sql`SELECT f.id,f.name,f.bytes,f.state FROM archive_media_assets l JOIN publication_archive p ON p.id=l.archive_id
      JOIN channels c ON c.id=p.channel_id JOIN memberships m ON m.org_id=c.org_id AND m.user_id=${actor.id}
      JOIN assets f ON f.id=l.asset_id AND f.org_id=c.org_id WHERE c.org_id=${req.params.id} AND p.id=${id} ORDER BY f.name,f.id`)).rows
  })
  app.post(path,async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.archive),asset=z.uuid().parse(req.body?.asset)
    return db.transaction(async tx=>{
      await editor(tx,actor,req.params.id)
      const row=(await tx.execute(sql`SELECT p.external_id,p.channel_id FROM publication_archive p JOIN channels c ON c.id=p.channel_id WHERE c.org_id=${req.params.id} AND p.id=${id} FOR SHARE`)).rows[0]
      if(!row)fail(404,'Архивная публикация недоступна.')
      await linkArchiveOriginals(tx,row.channel_id,[{externalId:row.external_id,assetIds:[asset]}]);return {ok:true}
    })
  })
}
