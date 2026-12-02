import sharp from 'sharp'
import {createHash} from 'node:crypto'
import {open,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {checkPublicationAsset} from './data-policy.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {verifiedStream} from './file-digest.mjs'
const digest=b=>createHash('sha256').update(b).digest('hex')
const failure=message=>Object.assign(Error(message),{statusCode:422})
function imageType(b,name){
  const hex=b.subarray(0,12).toString('hex'),text=b.toString('latin1',0,32)
  if(hex.startsWith('89504e470d0a1a0a'))return 'png'
  if(hex.startsWith('ffd8ff'))return 'jpeg'
  if(text.startsWith('GIF8')||text.slice(8,12)==='WEBP'||/^(49492a00|4d4d002a|424d)/.test(hex)||/^....ftyp(avif|avis|heic|heix|mif1)/s.test(text))return 'raster'
  if(hex.startsWith('0000000c6a5020200d0a870a') || hex.startsWith('0000000c4a584c20') || hex.startsWith('ff4fff51') || hex.startsWith('ff0a') || text.startsWith('8BPS'))return 'raster'
  if(/\.(png|jpe?g|jfif|gif|webp|avif|heic|heif|tiff?|bmp|svgz?|ico|dng|cr[23]|nef|arw|raf|orf|rw2|jxl|jp2|j2k|psd|psb|hdr|exr|ppm|pgm|pbm|pnm|jpe)$/i.test(name)||text.includes('<svg'))return 'unsupported'
  return ''
}
function plainPng(b){
  let at=8,header=false,data=false
  while(at+12<=b.length){
    const len=b.readUInt32BE(at),type=b.toString('ascii',at+4,at+8)
    if(at+12+len>b.length||!['IHDR','PLTE','tRNS','sRGB','gAMA','pHYs','IDAT','IEND'].includes(type))return false
    if((type==='sRGB' && len!==1)||(type==='gAMA' && len!==4)||(type==='pHYs' && len!==9))return false
    if(!header && type!=='IHDR')return false
    if(type==='IHDR'){if(header||len!==13)return false;header=true}
    if(type==='IDAT')data=true
    at+=12+len
    if(type==='IEND')return len===0 && data && at===b.length
  }
  return false
}
export async function publishBytes(bytes,name){
  const format=imageType(bytes,name)
  if(!format)return {bytes,name,mime:'application/octet-stream',photo:false}
  if(format==='unsupported')throw failure('Формат фотографии не поддерживает безопасную публикацию. Подготовьте PNG или JPEG.')
  try{
    const img=sharp(bytes,{limitInputPixels:40000000,failOn:'warning'})
    const meta=await img.metadata()
    if((meta.pages??1)>1)throw failure('Для анимации сначала подготовьте видеоверсию или отдельный кадр.')
    const png=format==='png' || meta.hasAlpha
    const rendered=await (png?img.rotate().png():img.rotate().jpeg({quality:92})).toBuffer()
    return {bytes:format==='png' && plainPng(bytes)?bytes:rendered,name:name.replace(/\.[^.]*$/,'')+(png?'.png':'.jpg'),mime:png?'image/png':'image/jpeg',photo:true}
  }catch(e){if(e.statusCode)throw e;throw failure('Не удалось подготовить безопасную копию фотографии.')}
}
export function registerPublicationCopies(app,db,user,fail,root){
  app.get('/api/assets/:id/publication-copy',async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const row=(await db.execute(sql`SELECT a.* FROM assets a JOIN memberships m ON m.org_id=a.org_id WHERE a.id=${id} AND m.user_id=${actor.id} AND a.state='clean'`)).rows[0]
    if(!row)fail(404,'Проверенный оригинал недоступен.')
    await checkPublicationAsset(db,row,actor.id,req.query.materialId,fail)
    if(req.query.sha256!==row.sha256)fail(409,'Оригинал изменился.')
    const path=join(root,id),f=await open(path,'r'),head=Buffer.alloc(64)
    try{await f.read(head,0,64,0)}finally{await f.close()}
    const isImage=imageType(head,row.name)
    let name=row.name,sha256=row.sha256,bytes=Number(row.bytes),mime='application/octet-stream',result
    if(isImage){
      if(bytes>25*1024*1024)fail(413,'Оригинал фотографии превышает 25 МБ.')
      const original=await readFile(path);if(digest(original)!==row.sha256)fail(409,'Контрольная сумма изменилась.')
      result=await publishBytes(original,row.name);name=result.name;mime=result.mime;sha256=digest(result.bytes);bytes=result.bytes.length
    }
    res.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
    if(req.query.info==='1')return {name,sha256,sourceSha256:row.sha256,bytes}
    if(req.query.copy && req.query.copy!==sha256)fail(409,'Контрольная сумма копии изменилась.')
    return res.type(mime).header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name)).send(result?.bytes??await verifiedStream(path,row.sha256))
  })
}
