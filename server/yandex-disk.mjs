import {createHash, randomUUID} from 'node:crypto'
import {open, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {checkUploadSpace, uploadReservationLock} from './asset-uploads.mjs'

const publicHosts=new Set(['yadi.sk','disk.yandex.ru','disk.yandex.com','disk.yandex.kz','disk.yandex.by','disk.360.yandex.ru'])
const metadataUrl='https://cloud-api.yandex.net/v1/disk/public/resources'
const MiB=1024*1024, pageSize=30
const problem=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
const cleanPart=value=>typeof value==='string' && value.length>0 && value!=='.' && value!=='..' && !/[\/\\\u0000-\u001f\u007f]/u.test(value)
const pathInput=z.string().max(4096).refine(path=>path==='/' || path.startsWith('/') && path.slice(1).split('/').every(cleanPart),'Выберите папку или файл в списке.')
const locationInput=z.strictObject({path:pathInput.default('/'),offset:z.coerce.number().int().min(0).max(1_000_000).default(0)})

export function publicLocation(value){
  let url
  try{url=new URL(value)}catch{}
  if(url?.protocol!=='https:' || url.username || url.password || url.port || !publicHosts.has(url.hostname)){
    throw problem(422,'Вставьте публичную HTTPS-ссылку Яндекс Диска на файл или папку.')
  }
  const parts=url.pathname.replace(/\/$/,'').slice(1).split('/')
  if(!['i','d'].includes(parts[0]) || !/^[\w-]+$/.test(parts[1]??''))throw problem(422,'Скопируйте ссылку через «Поделиться» в Яндекс Диске.')
  let names
  try{names=parts.slice(2).map(decodeURIComponent)}catch{}
  if(!names?.every(cleanPart))throw problem(422,'Путь внутри публичной ссылки не распознан.')
  const key=url.origin+'/'+parts.slice(0,2).join('/')
  return {key,prefix:names.length?'/'+names.join('/'):'',url:[key,...names.map(encodeURIComponent)].join('/')}
}

async function request(url,signal,fetcher){
  try{return await fetcher(url,{signal,redirect:'manual',headers:{'Accept-Encoding':'identity'}})}
  catch{throw problem(422,'Не удалось связаться с Яндекс Диском. Повторите попытку.')}
}
async function checkResponse(response){
  if(response.status===200)return
  await response.body?.cancel()
  if(response.status===429)throw problem(429,'Яндекс Диск временно ограничил скачивание. Попробуйте позже.')
  if([401,403,404,410].includes(response.status))throw problem(422,'Проверьте, что ссылка публичная, файл существует и владелец разрешил скачивание.')
  throw problem(422,'Яндекс Диск временно недоступен. Повторите попытку.')
}
async function remoteJson(location,path,offset,download,fetcher){
  const url=new URL(metadataUrl+(download?'/download':''))
  url.searchParams.set('public_key',location.key)
  const remotePath=location.prefix+(path==='/'?'':path)
  if(remotePath)url.searchParams.set('path',remotePath)
  if(!download){
    url.searchParams.set('offset',String(offset));url.searchParams.set('limit',String(pageSize))
    url.searchParams.set('sort','name')
    url.searchParams.set('fields','name,type,size,sha256,_embedded.total,_embedded.items.name,_embedded.items.type,_embedded.items.size')
  }
  const response=await request(url,AbortSignal.timeout(15000),fetcher)
  await checkResponse(response)
  const chunks=[]
  let size=0
  try{
    for await(const bytes of response.body){
      size+=bytes.length
      if(size>MiB)throw Error()
      chunks.push(bytes)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }catch{throw problem(422,'Не удалось прочитать ответ Яндекс Диска. Повторите попытку.')}
}
function entry(resource,path){
  if(!resource || !cleanPart(resource.name) || !['dir','file'].includes(resource.type))throw problem(422,'Яндекс Диск вернул недоступный объект.')
  if(resource.type==='dir')return {name:resource.name,type:'dir',path}
  const size=resource.size
  const maxBytes=(/\.(?:mp4|mov|webm|mkv|m4v|avi)$/i.test(resource.name)?500:25)*MiB
  const restriction=resource.name.length>200?'Название длиннее 200 символов':
    !Number.isSafeInteger(size)||size<=0?'Файл пуст или его размер неизвестен':size>maxBytes?'Больше '+maxBytes/MiB+' МБ':''
  return {name:resource.name,type:'file',path,size,restriction}
}
export async function browseDisk(location,path='/',offset=0,fetcher=fetch){
  const resource=await remoteJson(location,path,offset,false,fetcher)
  const item=entry(resource,path)
  if(item.type==='file')return {...item,items:[item],more:false}
  const items=resource._embedded?.items
  if(!Array.isArray(items) || items.length>pageSize)throw problem(422,'Не удалось прочитать содержимое папки.')
  const rows=items.map(child=>entry(child,(path==='/'?'':path)+'/'+child.name))
  const more=items.length>0 && (Number.isSafeInteger(resource._embedded.total)?offset+items.length<resource._embedded.total:items.length===pageSize)
  return {...item,items:rows,more,nextOffset:offset+rows.length}
}
function downloadUrl(value,base){
  let url
  try{url=new URL(value,base)}catch{}
  if(!url || url.protocol!=='https:' || url.port || url.username || url.password ||
      !/^(?:downloader\.disk\.yandex\.(?:ru|com|net)|(?:[a-z0-9-]+\.)*(?:storage|disk)\.yandex\.net)$/i.test(url.hostname))
    throw problem(422,'Яндекс Диск вернул неподдерживаемый адрес скачивания.')
  return url
}
export async function downloadDiskFile(location,path,meta,destination,fetcher=fetch){
  const link=await remoteJson(location,path,0,true,fetcher)
  let url=downloadUrl(link.href)
  const signal=AbortSignal.timeout(600_000)
  for(let hops=0;hops<=5;hops++){
    const response=await request(url,signal,fetcher)
    if([301,302,303,307,308].includes(response.status)){
      await response.body?.cancel()
      const next=response.headers.get('location')
      if(!next)break
      url=downloadUrl(next,url);continue
    }
    await checkResponse(response)
    const hash=createHash('sha256')
    let received=0
    const file=await open(destination,'wx',0o600)
    try{
      if(response.headers.has('content-length') && Number(response.headers.get('content-length'))!==meta.size)throw problem(409,'Размер файла на Диске изменился. Откройте папку заново.')
      for await(const chunk of response.body){
        received+=chunk.length
        if(received>meta.size)throw problem(413,'Получено больше данных, чем указано в карточке файла.')
        hash.update(chunk)
        await file.writeFile(chunk)
      }
      const sha256=hash.digest('hex')
      if(received!==meta.size || meta.sha256 && meta.sha256.toLowerCase()!==sha256)throw problem(409,'Файл передан не полностью или изменился. Повторите импорт.')
      await file.sync()
      return sha256
    }catch(error){
      if(error.code==='ENOSPC')throw problem(507,'На сервере недостаточно места для файла.')
      throw error.statusCode?error:problem(422,'Передача с Яндекс Диска прервалась. Повторите импорт.')
    }finally{await file.close();await response.body?.cancel().catch(()=>{})}
  }
  throw problem(422,'Яндекс Диск не предоставил файл для скачивания.')
}

export function registerYandexDisk(app,db,user,member,root,fetcher=fetch){
  const base='/api/organizations/:id/media-library/yandex-disk'
  async function source(tx,org,actor,id,write=false){
    await member(tx,org,actor,write)
    const row=(await tx.execute(sql`SELECT public_url FROM yandex_disk_sources WHERE id=${id} AND org_id=${org} FOR SHARE`)).rows[0]
    if(!row)throw problem(404,'Подключение к Яндекс Диску отсутствует.')
    return publicLocation(row.public_url)
  }
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      const editable=await member(tx,org,actor)
      const {rows}=await tx.execute(sql`SELECT id,name,kind FROM yandex_disk_sources WHERE org_id=${org} ORDER BY lower(name),id`)
      return {sources:rows,editable}
    })
  })
  app.post(base,async req=>{
    const actor=await user(req),org=req.params.id
    const {url}=z.strictObject({url:z.string().trim().max(2048)}).parse(req.body)
    await db.transaction(tx=>member(tx,org,actor,true))
    const location=publicLocation(url),listing=await browseDisk(location,'/',0,fetcher)
    return db.transaction(async tx=>{
      await member(tx,org,actor,true)
      const result=await tx.execute(sql`INSERT INTO yandex_disk_sources(id,org_id,public_url,name,kind)
        VALUES(${randomUUID()},${org},${location.url},${listing.name},${listing.type})
        ON CONFLICT(org_id,public_url) DO UPDATE SET name=excluded.name,kind=excluded.kind RETURNING id,name,kind`)
      return {source:result.rows[0],listing}
    })
  })
  app.get(base+'/:source',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.source)
    const {path,offset}=locationInput.parse(req.query)
    const location=await db.transaction(tx=>source(tx,org,actor,id))
    return browseDisk(location,path,offset,fetcher)
  })
  app.delete(base+'/:source',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.source)
    return db.transaction(async tx=>{
      await member(tx,org,actor,true)
      await tx.execute(sql`DELETE FROM yandex_disk_sources WHERE id=${id} AND org_id=${org}`)
      return {removed:true}
    })
  })
  app.post(base+'/:source/import',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.source)
    const {path}=z.strictObject({path:pathInput}).parse(req.body)
    const location=await db.transaction(tx=>source(tx,org,actor,id,true))
    const meta=await remoteJson(location,path,0,false,fetcher),item=entry(meta,path)
    if(item.type!=='file')throw problem(422,'Выберите файл внутри папки.')
    if(item.restriction)throw problem(422,item.restriction)
    const upload=randomUUID(),destination=join(root,upload)
    await db.transaction(async tx=>{
      await source(tx,org,actor,id,true)
      await tx.execute(uploadReservationLock)
      await checkUploadSpace(tx,root,item.size)
      // The standard upload expiry worker also reclaims a download interrupted by a server restart.
      await tx.execute(sql`INSERT INTO asset_uploads(id,actor_id,org_id,name,bytes)
        VALUES(${upload},${actor.id},${org},${item.name},${item.size})`)
    })
    try{
      const digest=await downloadDiskFile(location,path,meta,destination,fetcher)
      return await db.transaction(async tx=>{
        await source(tx,org,actor,id,true)
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org+digest}))`)
        const {rows:[match]}=await tx.execute(sql`SELECT id,name,state FROM assets WHERE org_id=${org} AND sha256=${digest}
          AND name=${item.name} AND bytes=${item.size} AND origin='external' AND source_asset_id IS NULL LIMIT 1`)
        if(match)return {...match,existing:true}
        const {rows:[asset]}=await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256,origin)
          VALUES(${upload},${org},${item.name},${item.size},${digest},'external') RETURNING id,name,state`)
        await tx.execute(sql`DELETE FROM asset_uploads WHERE id=${upload}`)
        return {...asset,existing:false}
      })
    }finally{
      await db.transaction(async tx=>{
        const reservation=await tx.execute(sql`SELECT id FROM asset_uploads WHERE id=${upload} FOR UPDATE`)
        if(reservation.rowCount){
          await rm(destination,{force:true})
          await tx.execute(sql`DELETE FROM asset_uploads WHERE id=${upload}`)
        }
      })
    }
  })
}
