import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {readPhotoCredits} from './read-photo-credits.mjs'

const adapterVersion=1
const signature=(bytes,hex)=>bytes.subarray(0,hex.length/2).toString('hex')===hex
function supported(bytes){
  if(signature(bytes,'89504e470d0a1a0a')||signature(bytes,'ffd8ff')||signature(bytes,'49492a00')||signature(bytes,'4d4d002a'))return true
  const head=bytes.subarray(0,12).toString('latin1')
  return head.startsWith('RIFF') && head.slice(8)==='WEBP'
}

export function registerPhotoCredits(app,db,user,fail,{root,extract=readPhotoCredits}){
  app.post('/api/assets/:id/photo-credits',async (req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      const asset=(await tx.execute(sql`SELECT a.id,a.sha256,a.state,a.bytes,m.role FROM assets a JOIN memberships m ON m.org_id=a.org_id
        JOIN users u ON u.id=m.user_id WHERE a.id=${id} AND u.id=${actor.id} AND NOT u.disabled FOR UPDATE OF a FOR SHARE OF m,u`)).rows[0]
      if(!asset)fail(404,'Оригинал недоступен.')
      if(!['editor','approver','admin'].includes(asset.role))fail(403,'Недостаточно прав для обработки оригинала.')
      if(asset.state!=='clean')fail(409,'Прочитать метаданные можно после проверки безопасности файла.')
      if(!asset.sha256 || asset.bytes<=0 || asset.bytes>20*1024*1024)fail(422,'У файла нет подходящего оригинала для чтения метаданных.')
      const path=resolve(root,id)
      let bytes
      try{bytes=await readFile(path)}catch{fail(409,'Сохранённый оригинал недоступен.')}
      if(bytes.length!==asset.bytes || createHash('sha256').update(bytes).digest('hex')!==asset.sha256)
        fail(409,'Контрольная сумма оригинала изменилась.')
      if(!supported(bytes))fail(422,'Метаданные можно прочитать у фотографий JPEG, PNG, TIFF и WebP.')
      const cached=await tx.execute(sql`SELECT metadata FROM asset_photo_credits WHERE asset_id=${id}
        AND source_hash=${asset.sha256} AND adapter_version=${adapterVersion}`)
      if(cached.rowCount)return {...cached.rows[0].metadata,fromCache:true}
      const metadata=await extract(path)
      await tx.execute(sql`INSERT INTO asset_photo_credits(asset_id,source_hash,adapter_version,metadata)
        VALUES(${id},${asset.sha256},${adapterVersion},${JSON.stringify(metadata)}::jsonb)
        ON CONFLICT(asset_id) DO UPDATE SET source_hash=excluded.source_hash,adapter_version=excluded.adapter_version,
        metadata=excluded.metadata,extracted_at=clock_timestamp()`)
      return {...metadata,fromCache:false}
    }).catch(error=>{
      if(error.statusCode===503)return res.code(503).send({error:'Локальный ExifTool недоступен. Авторство и условия можно заполнить вручную.'})
      throw error
    })
  })
}
