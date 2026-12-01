import {storyScenes} from './semantic-media.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {fileDigest} from './file-digest.mjs'
import {withMediaInput} from './media-input.mjs'
import {organizationProfile} from './editorial-policy.mjs'
import {videoOptions,sceneSuggestions} from './video-studio.mjs'
export function registerVideoLibrary(app,db,user,fail,root){
  const base='/api/assets/:id'
  async function editor(tx,id,actor){
    const row=(await tx.execute(sql`SELECT a.* FROM assets a JOIN memberships m ON m.org_id=a.org_id JOIN users u ON u.id=m.user_id
      WHERE a.id=${id} AND u.id=${actor.id} AND NOT u.disabled AND m.role IN ('editor','admin','approver') FOR SHARE OF a,m,u`)).rows[0]
    if(!row)fail(403,'Недостаточно прав для обработки видео.')
    if(row.state!=='clean')fail(409,'Оригинал должен пройти проверку.')
    return row
  }
  app.post(base+'/video-jobs',async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const v=z.strictObject({kind:z.enum(['clip','cover','captions']),start:z.number().min(0).max(1e9),end:z.number().min(0).max(1e9),options:videoOptions.optional()}).parse(req.body)
    const from=Math.round(v.start*1000),to=v.kind==='cover'?from:Math.round(v.end*1000),options=v.options || {}
    if(v.kind!=='cover' && (to<=from || to-from>120000))fail(422,'Выберите фрагмент длительностью до 120 секунд.')
    const row=await db.transaction(async tx=>{
      const asset=await editor(tx,id,actor)
      const {value:profile}=await organizationProfile(tx,asset.org_id)
      if(v.kind==='clip'){
        if(!options.logo&&profile.logo)options.logo=profile.logo
        if(!options.intro&&profile.videoIntro)options.intro=profile.videoIntro.slice(0,120)
        if(profile.palette)options.background=profile.palette
        if(profile.paletteText)options.textColor=profile.paletteText
      }
      for(const other of new Set([options.logo,options.voice,...(options.segments || []).map(s=>s.assetId)].filter(Boolean))){
        if((await editor(tx,other,actor)).org_id!==asset.org_id)fail(403,'Исходник принадлежит другой организации.')
      }
      return (await tx.execute(sql`INSERT INTO video_exports(id,asset_id,kind,start_ms,end_ms,actor_id,options)
        VALUES(${randomUUID()},${id},${v.kind},${from},${to},${actor.id},${JSON.stringify(options)}::jsonb)
        ON CONFLICT(asset_id,kind,start_ms,end_ms,(md5(options::text))) DO UPDATE SET
          actor_id=CASE WHEN video_exports.state='failed' THEN excluded.actor_id ELSE video_exports.actor_id END,
          state=CASE WHEN video_exports.state='failed' THEN 'queued' ELSE video_exports.state END,error=NULL RETURNING id,state`)).rows[0]
    })
    return res.code(202).send(row)
  })
  let analyzing=false
  app.post(base+'/video-scenes',async req=>{
    const actor=await user(req),asset=await editor(db,z.uuid().parse(req.params.id),actor)
    const start=z.number().finite().min(0).max(86400).parse(req.body?.start)
    if(analyzing)fail(429,'Анализатор сцен занят.')
    analyzing=true
    try{return await withMediaInput(join(root,asset.id),async path=>{
      if(await fileDigest(path)!==asset.sha256)fail(409,'Контрольная сумма изменилась.')
      const cuts=await sceneSuggestions(path,start)
      const captions=(await db.execute(sql`SELECT segments FROM asset_transcripts WHERE asset_id=${asset.id} AND source_hash=${asset.sha256}`)).rows[0]?.segments??[]
      if(req.body.semantic===true)return storyScenes(db,asset,actor.id,path,start,cuts,captions)
      return cuts.map(c=>{
        const speech=captions.find(s=>s.end>c.start*1000 && s.start<c.end*1000)
        return {...c,reason:speech?'Смена сцены · '+speech.text:c.reason}
      })
    })}finally{analyzing=false}
  })
  app.post(base+'/video-jobs/:job/attach',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),job=z.uuid().parse(req.params.job)
    let path
    try{return await db.transaction(async tx=>{
      const source=await editor(tx,id,actor)
      const row=(await tx.execute(sql`SELECT kind,result,options,output_asset_id FROM video_exports WHERE id=${job} AND asset_id=${id} AND state='ready' FOR UPDATE`)).rows[0]
      if(!row)fail(409,'Сначала завершите экспорт.')
      if(row.output_asset_id)return (await tx.execute(sql`SELECT id,name,state FROM assets WHERE id=${row.output_asset_id}`)).rows[0]
      const file=randomUUID(),ext={cover:'jpg',clip:'mp4',captions:'vtt'}[row.kind],name='Экспорт-'+job.slice(0,8)+'.'+ext
      const originIds=[id,row.options.logo,row.options.voice,...(row.options.segments || []).map(s=>s.assetId)].filter(Boolean)
      const generated=(await tx.execute(sql`SELECT 1 FROM assets WHERE org_id=${source.org_id} AND origin='generated' AND id IN(SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(originIds)}::jsonb)) LIMIT 1`)).rowCount
      const bytes=Buffer.from(row.result)
      const location=join(root,file)
      await writeFile(location,bytes,{flag:'wx',mode:0o600});path=location
      await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256,origin,source_asset_id) VALUES
        (${file},${source.org_id},${name},${bytes.length},${createHash('sha256').update(bytes).digest('hex')},${generated?'generated':source.origin},${id})`)
      await tx.execute(sql`UPDATE video_exports SET output_asset_id=${file} WHERE id=${job}`)
      return {id:file,name,state:'quarantine'}
    })}catch(e){if(path)await unlink(path);throw e}
  })
}
