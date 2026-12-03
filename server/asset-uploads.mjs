import {createHash, randomUUID} from 'node:crypto'
import {fileDigest} from './file-digest.mjs'
import {constants} from 'node:fs'
import {open, rm, statfs} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const MiB=1024*1024
const chunkSize=4*MiB
const checksum=z.string().regex(/^[0-9a-f]{64}$/)
const uploadInput=z.strictObject({
  org:z.string().min(1), name:z.string().min(1).max(200),
  bytes:z.number().int().positive(), sha256:checksum
})
const videoName=/\.(?:mp4|mov|webm|mkv|m4v|avi)$/i
const renewed=sql`clock_timestamp()+interval '24 hours'`

function status(row){
  return {id:row.id,offset:row.received,chunkSize,state:row.completed?'complete':'uploading'}
}

// Keep one private inode per session. A file only becomes addressable through
// asset routes when the verified asset row and the completion flag commit together.
async function appendChunk(path,offset,bytes){
  const handle=await open(path,constants.O_RDWR | (offset===0?constants.O_CREAT:0),0o600)
  try {
    if((await handle.stat()).size<offset) throw new Error('В оригинале отсутствует подтверждённая часть')
    // A crash between fsync and COMMIT may have left unacknowledged bytes.
    await handle.truncate(offset)
    let written=0
    while(written<bytes.length){
      const result=await handle.write(bytes,written,bytes.length-written,offset+written)
      if(!result.bytesWritten) throw new Error('Запись части прервана')
      written+=result.bytesWritten
    }
    await handle.sync()
    // Node on Windows can flush the file, but cannot flush a directory handle.
    if(offset===0 && process.platform!=='win32'){
      const directory=await open(dirname(path),'r')
      try {await directory.sync()} finally {await directory.close()}
    }
  } finally {await handle.close()}
}

export async function expireUploads(db,root){
  await db.transaction(async tx=>{
    const {rows}=await tx.execute(sql`SELECT id,completed FROM asset_uploads
      WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 128 FOR UPDATE SKIP LOCKED`)
    for(const row of rows){
      if(!row.completed)await rm(join(root,row.id),{force:true})
      await tx.execute(sql`DELETE FROM asset_uploads WHERE id=${row.id}`)
    }
  })
}

export const uploadReservationLock=sql`SELECT pg_advisory_xact_lock(684205)`
export async function checkUploadSpace(tx,root,bytes){
  const totals=(await tx.execute(sql`SELECT count(*) AS sessions,coalesce(sum(bytes),0) AS reserved,
    coalesce(sum(bytes-received),0) AS remaining FROM asset_uploads WHERE NOT completed`)).rows[0]
  const fs=await statfs(root)
  if(Number(totals.sessions)>=64 || Number(totals.reserved)+bytes>2048*MiB ||
      Number(totals.remaining)+bytes+64*MiB>fs.bavail*fs.bsize)
    throw Object.assign(new Error('Недостаточно места для загрузки'),{statusCode:507})
}

export function registerAssetUploads(app,db,user,requireMaterialEditor,fail,root){
  app.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:chunkSize},(_req,body,done)=>done(null,body))
  const base='/api/asset-uploads'
  const timer=setInterval(()=>expireUploads(db,root).catch(error=>app.log.error(error)),60000)
  timer.unref()
  app.addHook('onClose',async()=>clearInterval(timer))

  async function session(req,fn){
    const actor=await user(req), id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{
      const row=(await tx.execute(sql`SELECT * FROM asset_uploads
        WHERE id=${id} AND actor_id=${actor.id} AND sha256 IS NOT NULL AND expires_at>clock_timestamp() FOR UPDATE`)).rows[0]
      if(!row)fail(404,'Загрузка недоступна или срок истёк')
      await requireMaterialEditor(tx,actor,row.org_id)
      return fn(tx,row)
    })
  }
  app.post(base,async req=>{
    const actor=await user(req)
    const input=uploadInput.parse(req.body)
    if(input.bytes>(videoName.test(input.name)?500:25)*MiB)fail(413,'Превышен допустимый размер оригинала')
    return db.transaction(async tx=>{
      await requireMaterialEditor(tx,actor,input.org)
      await tx.execute(uploadReservationLock)
      const existing=(await tx.execute(sql`SELECT *,expires_at>clock_timestamp() AS resumable FROM asset_uploads WHERE actor_id=${actor.id}
        AND org_id=${input.org} AND name=${input.name} AND bytes=${input.bytes} AND sha256=${input.sha256} FOR UPDATE`)).rows[0]
      if(existing?.resumable)return status(existing)
      if(existing){
        if(!existing.completed)await rm(join(root,existing.id),{force:true})
        await tx.execute(sql`DELETE FROM asset_uploads WHERE id=${existing.id}`)
      }
      await checkUploadSpace(tx,root,input.bytes)
      const row=(await tx.execute(sql`INSERT INTO asset_uploads(id,actor_id,org_id,name,bytes,sha256)
        VALUES(${randomUUID()},${actor.id},${input.org},${input.name},${input.bytes},${input.sha256}) RETURNING *`)).rows[0]
      return status(row)
    })
  })
  app.get(base+'/:id',req=>session(req,(_tx,row)=>status(row)))
  app.put(base+'/:id/chunks',{bodyLimit:chunkSize,config:{rateLimit:{max:600}}},req=>session(req,async(tx,row)=>{
    const bytes=req.body, offset=z.coerce.number().int().nonnegative().parse(req.query.offset)
    if(!Buffer.isBuffer(bytes) || !bytes.length)fail(422,'Требуется непустая двоичная часть файла')
    if(row.completed || row.received!==offset)fail(409,'Сверьте подтверждённое смещение загрузки')
    if(offset+bytes.length>row.bytes)fail(413,'Часть превышает заявленный размер оригинала')
    if(checksum.parse(req.headers['x-chunk-sha256'])!==createHash('sha256').update(bytes).digest('hex'))
      fail(422,'Контрольная сумма части не совпадает')
    const fs=await statfs(root)
    if(fs.bavail*fs.bsize<bytes.length+64*MiB)fail(507,'Недостаточно места для загрузки')
    await appendChunk(join(root,row.id),offset,bytes)
    const updated=await tx.execute(sql`UPDATE asset_uploads SET received=${offset+bytes.length},
      expires_at=${renewed} WHERE id=${row.id} RETURNING *`)
    return status(updated.rows[0])
  }))
  app.post(base+'/:id/complete',async req=>{
    const result=await session(req,async(tx,row)=>{
      if(row.completed){
        const asset=(await tx.execute(sql`SELECT state FROM assets WHERE id=${row.id} AND org_id=${row.org_id}`)).rows[0]
        if(!asset)fail(404,'Оригинал недоступен')
        return {id:row.id,state:asset.state}
      }
      if(row.received!==row.bytes)fail(409,'Оригинал загружен не полностью')
      if(await fileDigest(join(root,row.id))!==row.sha256){
        await tx.execute(sql`UPDATE asset_uploads SET received=0 WHERE id=${row.id}`)
        return null
      }
      await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256)
        VALUES(${row.id},${row.org_id},${row.name},${row.bytes},${row.sha256})`)
      await tx.execute(sql`UPDATE asset_uploads SET completed=true,expires_at=${renewed} WHERE id=${row.id}`)
      return {id:row.id,state:'quarantine'}
    })
    if(!result)fail(422,'Контрольная сумма оригинала не совпадает. Повторите загрузку.')
    return result
  })
}
