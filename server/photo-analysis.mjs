import {evaluateFrames} from './semantic-media.mjs'
import sharp from 'sharp'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {renderPhotoVariant} from './render-photo-variant.mjs'
export async function rankCrops(bytes,width,height){
  const scale=256/Math.max(width,height),options={width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),fit:'cover',format:'png'}
  const results=[]
  for(const position of ['centre','north','south','east','west']){
    const crop=await renderPhotoVariant(bytes,{...options,position}),stats=await sharp(crop.bytes).stats()
    const detail=Math.min(1,stats.sharpness/10),entropy=stats.entropy/8
    results.push({position,detail,entropy,score:Math.round((detail*.4+entropy*.6)*100),preview:'data:image/png;base64,'+crop.bytes.toString('base64')})
  }
  return results.sort((a,b)=>b.score-a.score)
}
export function registerPhotoAnalysis(app,db,user,fail,root){
  let active=false
  app.post('/api/assets/:id/photo-composition',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const {width,height}=z.object({width:z.number().int().min(1).max(4096),height:z.number().int().min(1).max(4096)}).parse(req.body)
    const row=(await db.execute(sql`SELECT a.* FROM assets a JOIN memberships m ON m.org_id=a.org_id WHERE a.id=${id}
      AND m.user_id=${actor.id} AND m.role IN ('editor','admin','approver') AND a.state='clean'`)).rows[0]
    if(!row || row.bytes>20*1024*1024)fail(409,'Выберите проверенное фото до 20 МБ.')
    if(active)fail(429,'Анализатор фотографий занят.')
    active=true
    try{const bytes=await readFile(join(root,id))
      if(createHash('sha256').update(bytes).digest('hex')!==row.sha256)fail(409,'Контрольная сумма изменилась.')
      const crops=await rankCrops(bytes,width,height)
      if(req.body.semantic===true)return evaluateFrames(db,row.org_id,actor.id,crops.map(c=>({image:Buffer.from(c.preview.split(',')[1],'base64'),data:c})),'Выбери лучший кадр: главный объект должен читаться и оставаться в границах.')
      return crops
    }finally{active=false}
  })
}
