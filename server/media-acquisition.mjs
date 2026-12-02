import {mediaRoutes,mediaProfile,comfyGenerate,withMediaRoute} from './media-models.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm,writeFile,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {z} from 'zod'
import {readPublicHttps} from './read-public-feed.mjs'

const run=promisify(execFile)
const problem=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
async function writer(tx,org,actor){
  const found=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${org} AND u.id=${actor}
    AND NOT u.disabled AND m.role IN ('editor','admin','approver') FOR SHARE OF m,u`)
  if(!found.rowCount)throw problem(403,'Нет прав редактора организации.')
}
async function store(tx,root,org,bytes,origin,title,paths,video=false){
  const png=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a',jpg=bytes.subarray(0,3).toString('hex')==='ffd8ff',
    webp=bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'
  if(video && (bytes.toString('latin1',4,8)!=='ftyp' || bytes.length>32*1024*1024))throw problem(422,'Выходной файл не является поддерживаемым MP4.')
  if(!video && !png && !jpg && !webp)throw problem(422,'Выберите прямую ссылку на PNG, JPEG или WebP.')
  if(!video && bytes.length>10*1024*1024)throw problem(413,'Изображение превышает 10 МБ.')
  const id=randomUUID(),name=title.slice(0,130).replace(/[^\p{L}\p{N} _-]/gu,'_')+'.'+(video?'mp4':png?'png':jpg?'jpg':'webp')
  const path=join(root,id)
  await writeFile(path,bytes,{flag:'wx',mode:0o600});paths.push(path)
  await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256,origin) VALUES(${id},${org},${name},${bytes.length},${createHash('sha256').update(bytes).digest('hex')},${origin})`)
  return {id,name,state:'quarantine',origin}
}
const reference=z.object({title:z.string().trim().min(1).max(500),url:z.httpUrl().max(2048),imageUrl:z.httpUrl().max(2048),
  author:z.string().trim().min(1).max(500),terms:z.string().trim().min(1).max(4000),verified:z.literal(true)})
export function registerMediaAcquisition(app,db,user,root){
  const base='/api/organizations/:id'
  app.post(base+'/image-import',async req=>{
    const ref=reference.parse(req.body),actor=await user(req),org=req.params.id,paths=[]
    await writer(db,org,actor.id)
    const {raw}=await readPublicHttps(ref.imageUrl,{accept:'image/png,image/jpeg,image/webp',maxBytes:10*1024*1024})
    try{return await db.transaction(async tx=>{
      await writer(tx,org,actor.id)
      const fingerprint=createHash('sha256').update(JSON.stringify([ref.imageUrl,ref.url,ref.author,ref.terms])).update(raw).digest('hex')
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org+fingerprint}))`)
      const existing=(await tx.execute(sql`SELECT a.id,a.name,a.state,a.origin FROM imported_image_references r JOIN assets a ON a.id=r.asset_id
        WHERE r.org_id=${org} AND r.reference_hash=${fingerprint}`)).rows[0]
      if(existing)return existing
      const asset=await store(tx,root,org,raw,'external',ref.title,paths)
      await tx.execute(sql`INSERT INTO imported_image_references(org_id,reference_hash,image_url,asset_id) VALUES(${org},${fingerprint},${ref.imageUrl},${asset.id})`)
      await tx.execute(sql`INSERT INTO asset_rights_versions(asset_id,revision,author,source,terms,verified,updated_by)
        VALUES(${asset.id},1,${ref.author},${ref.url},${ref.terms},true,${actor.id})`)
      return asset
    })}catch(error){await Promise.all(paths.map(p=>unlink(p)));throw error}
  })
  for(const operation of ['image-generation','video-generation']){
  app.post(base+'/'+operation,async(req,res)=>{
    const actor=await user(req),org=req.params.id,prompt=z.string().trim().min(3).max(1200).parse(req.body?.prompt)
    const routes=await mediaRoutes(db,org,actor.id,operation)
    if(!routes.length)throw problem(503,'Назначьте локальный генератор для этой операции в реестре ИИ.')
    return db.transaction(async tx=>{
      await writer(tx,org,actor.id)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org}))`)
      const count=(await tx.execute(sql`SELECT count(*)::int AS n FROM local_image_jobs WHERE org_id=${org} AND state='queued'`)).rows[0].n
      if(count>=3)throw problem(429,'В очереди уже три иллюстрации организации.')
      const id=randomUUID()
      await tx.execute(sql`INSERT INTO local_image_jobs(id,org_id,actor_id,prompt,operation) VALUES(${id},${org},${actor.id},${prompt},${operation})`)
      return res.code(202).send({id})
    })
  })
  app.get(base+'/'+operation,async req=>{
    const actor=await user(req),org=req.params.id
    await writer(db,org,actor.id)
    return (await db.execute(sql`SELECT j.id,j.prompt,j.state,j.error,j.model_used AS model,a.id AS "assetId",a.name,a.state AS "assetState"
      FROM local_image_jobs j LEFT JOIN assets a ON a.id=j.asset_id WHERE j.org_id=${org} AND j.operation=${operation} ORDER BY created_at DESC LIMIT 20`)).rows
  })
  }
}
export async function registerImageWorker(boss,pool,root){
  const queue='local-image-generation',db=drizzle(pool)
  await boss.createQueue(queue)
  await boss.work(queue,{batchSize:1},async()=>{
    const paths=[]
    try{await db.transaction(async tx=>{
      if(!(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(7942393) AS ok`)).rows[0].ok)return
      const job=(await tx.execute(sql`SELECT * FROM local_image_jobs WHERE NOT on_hold AND automation_allowed('generation',org_id) AND state='queued' ORDER BY priority DESC,created_at LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0]
      if(!job)return
      const directory=await mkdtemp(join(tmpdir(),'cm-image-'))
      try{
        await writer(tx,job.org_id,job.actor_id)
        const video=job.operation==='video-generation'
        const generated=await withMediaRoute(db,job.org_id,job.actor_id,job.operation,async route=>{
          if(route.kind==='comfyui'){
            const bytes=await comfyGenerate(route,job.prompt)
            if(video){
              const output=join(directory,'generated.mp4')
              await writeFile(output,bytes)
              const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-show_entries','stream=codec_type,width,height:format=duration','-of','json',output],{timeout:15000})
              const metadata=JSON.parse(stdout),stream=metadata.streams.find(s=>s.codec_type==='video')
              if(!stream || stream.width*stream.height>3840*2160 || !(Number(metadata.format.duration)>0 && Number(metadata.format.duration)<=120))throw problem(422,'Граф должен вернуть видео до 4K и 120 секунд.')
            }
            return bytes
          }
          const profile=await mediaProfile(route)
          if(!profile.modelPath)throw problem(503,'Не задана локальная модель stable-diffusion.cpp.')
          const output=join(directory,'image.png')
          await run(process.env.SD_CLI_PATH || 'sd-cli',['-m',profile.modelPath,'-p',job.prompt,'-W','512','-H','512','--steps','12','-t','2','-o',output],{timeout:600000,killSignal:'SIGKILL',maxBuffer:2*1024*1024})
          return readFile(output)
        })
        const image=await store(tx,root,job.org_id,generated.value,'generated',(video?'ИИ-видео ':'ИИ-иллюстрация ')+job.id,paths,video)
        await tx.execute(sql`UPDATE local_image_jobs SET state='ready',asset_id=${image.id},model_used=${generated.model} WHERE id=${job.id}`)
      }catch(e){await tx.execute(sql`UPDATE local_image_jobs SET state='failed',error=${e.statusCode?e.message:'Локальный генератор не завершил работу. Проверьте модель и память.'} WHERE id=${job.id}`)}
      finally{await rm(directory,{force:true,recursive:true})}
    })}catch(e){await Promise.all(paths.map(p=>unlink(p)));throw e}
  })
  await boss.schedule(queue,'* * * * *')
}
