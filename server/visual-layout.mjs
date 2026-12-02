import {randomUUID,createHash} from 'node:crypto'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import sharp from 'sharp'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {renderPhotoVariant} from './render-photo-variant.mjs'
import {channelNetwork} from '../src/channel-address.js'
import {channelCanvases,filled} from '../src/visual-layout.js'
const unit=z.number().finite().min(0).max(1),color=z.string().regex(/^#[0-9a-f]{6}$/i)
const area={x:unit,y:unit,w:unit.min(.01),h:unit.min(.01),opacity:unit}
const layer=z.discriminatedUnion('type',[z.strictObject({...area,type:z.literal('text'),text:z.string().max(800),color,font:z.enum(['serif','sans-serif','monospace']),size:unit.min(.01).max(.25)}),
  z.strictObject({...area,type:z.literal('image'),assetId:z.uuid().nullable()})]).refine(l=>l.x+l.w<=1.00001 && l.y+l.h<=1.00001,'Слой выходит за поля кадра.')
export const frameInput=z.strictObject({template:z.string().max(100),background:color,fields:z.record(z.string().max(60),z.string().max(240)).refine(v=>Object.keys(v).length<=20),layers:z.array(layer).min(1).max(16)})
const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
export async function renderFrame(frame,channel,load){
  const [width,height]=channelCanvases[channel],layers=[]
  let generated=false
  for(const l of frame.layers){
    const left=Math.round(width*l.x),top=Math.round(height*l.y),w=Math.min(width-left,Math.max(1,Math.round(width*l.w))),h=Math.min(height-top,Math.max(1,Math.round(height*l.h)))
    let input
    if(l.type==='image'){
      if(!l.assetId)continue
      const asset=await load(l.assetId);generated ||= asset.origin==='generated'
      input=(await renderPhotoVariant(asset.bytes,{width:w,height:h,fit:'cover',format:'png'})).bytes
      if(l.opacity!==1)input=await sharp(input).ensureAlpha().linear([1,1,1,l.opacity],[0,0,0,0]).png().toBuffer()
    }else{
      const fontSize=Math.max(8,Math.round(width*l.size)),lines=filled(l.text,frame.fields).split('\n')
      const text=lines.map((s,i)=>'<text x="0" y="'+(fontSize+i*fontSize*1.16)+'">'+escape(s)+'</text>').join('')
      input=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><g font-family="'+l.font+'" font-size="'+fontSize+'" fill="'+l.color+'" opacity="'+l.opacity+'">'+text+'</g></svg>')
    }
    layers.push({input,top,left})
  }
  if(generated)layers.push({input:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="215" height="38"><rect width="100%" height="100%" fill="#111"/><text x="8" y="27" fill="#fff" font-size="21">ИИ-иллюстрация</text></svg>'),left:12,top:height-50})
  return {bytes:await sharp({create:{width,height,channels:3,background:frame.background}}).composite(layers).jpeg({quality:86}).toBuffer(),generated}
}
export function registerVisualLayouts(app,db,user,fail,root){
  let active=0
  app.post('/api/organizations/:id/visual-export',async req=>{
    const actor=await user(req),org=req.params.id
    const {frame,channel}=z.strictObject({frame:frameInput,channel:z.string().regex(/^(?:telegram|vk|max)(?:~[0-9a-f-]{36})?$/)}).parse(req.body)
    if(active>=2)fail(429,'Оба обработчика изображений заняты.')
    let temp;active++
    try{return await db.transaction(async tx=>{
      const writer=(await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${org} AND u.id=${actor.id} AND NOT u.disabled AND m.role IN ('editor','admin','approver') FOR SHARE OF m,u`)).rowCount
      if(!writer)fail(403,'Нет прав редактора.')
      if(channel.includes('~') && !(await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${org} AND platform=${channel}`)).rowCount)fail(422,'Канал недоступен.')
      const result=await renderFrame(frame,channelNetwork(channel),async id=>{
        const row=(await tx.execute(sql`SELECT bytes,origin,sha256 FROM assets WHERE id=${id} AND org_id=${org} AND state='clean' FOR SHARE`)).rows[0]
        if(!row || row.bytes>20*1024*1024)fail(409,'Источник отсутствует, находится в карантине или превышает 20 МБ.')
        const bytes=await readFile(join(root,id))
        if(createHash('sha256').update(bytes).digest('hex')!==row.sha256)fail(409,'Контрольная сумма источника изменилась.')
        return {bytes,origin:row.origin}
      })
      const hash=createHash('sha256').update(result.bytes).digest('hex'),origin=result.generated?'generated':'unspecified'
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org+hash}))`)
      const existing=(await tx.execute(sql`SELECT id,name,state,origin FROM assets WHERE org_id=${org} AND sha256=${hash} AND visual_composite AND origin=${origin} AND name=${frame.template+'-'+channel+'.jpg'} ORDER BY id LIMIT 1`)).rows[0]
      if(existing)return existing
      const id=randomUUID(),name=frame.template+'-'+channel+'.jpg'
      const path=join(root,id);await writeFile(path,result.bytes,{flag:'wx',mode:0o600});temp=path
      await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256,origin,visual_composite) VALUES(${id},${org},${name},${result.bytes.length},${hash},${origin},true)`)
      for(const source of new Set(frame.layers.map(l=>l.assetId).filter(Boolean)))await tx.execute(sql`INSERT INTO visual_asset_sources VALUES(${id},${source})`)
      return {id,name,state:'quarantine',origin}
    })}catch(e){if(temp)await unlink(temp);throw e}finally{active--}
  })
}
