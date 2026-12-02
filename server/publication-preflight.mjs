import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {channelNetwork} from '../src/channel-address.js'
import {effectivePlatformFiles,publicationText,plainText} from '../src/editor-data.js'
import {prepareDeliveryMedia} from './delivery-media.mjs'
import {channelEdition} from './channel-edition.mjs'
import {maxMessage} from './max-delivery.mjs'

export function registerPublicationPreflight(app,db,user,fail,root){
  app.get('/api/posts/:id/preflight',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const {channel,revision}=z.strictObject({channel:z.string().min(1).max(64),revision:z.coerce.number().int().positive()}).parse(req.query)
    const row=(await db.execute(sql`SELECT p.org_id,p.revision,p.content,a.snapshot FROM materials p JOIN memberships m ON m.org_id=p.org_id AND m.user_id=${actor.id}
      JOIN channels c ON c.org_id=p.org_id AND c.platform=${channel} LEFT JOIN material_approvals a ON a.material_id=p.id AND a.revision=p.revision WHERE p.id=${id}`)).rows[0]
    if(!row)fail(404,'Материал или канал недоступен.')
    if(row.revision!==revision)fail(409,'Версия изменилась. Откройте актуальный материал.')
    const selected=row.snapshot||row.content,network=channelNetwork(channel)
    if(!selected.platforms?.includes(channel))fail(422,'Канал не выбран для этой версии.')
    const post=channelEdition(selected,channel,network),files=effectivePlatformFiles(post,network)
    const reasons=[]
    const text=publicationText(post,network)
    const maximum={telegram:4096,max:4000,vk:15895}[network]
    if(!maximum)reasons.push('У этой площадки нет адаптера автоматической отправки.')
    else if(Array.from(network==='max'?maxMessage(text).text:plainText(text)).length>maximum)reasons.push('Длина текста превышает предел адаптера: '+maximum+'.')
    if(!files.length&&!post.image&&!text.trim())reasons.push('Нет текста и вложений.')
    if((files.length||post.image)&&maximum){
      if(!row.snapshot){
        const ids=files.map(f=>f.id)
        const rows=(await db.execute(sql`SELECT id,name,sha256 FROM assets WHERE org_id=${row.org_id} AND id IN(SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`)).rows
        post.approvedFiles=Object.fromEntries(rows.map(r=>[r.id,r]))
      }
      const result=await prepareDeliveryMedia(db,post,row.org_id,text,root,network)
      if(result.reason)reasons.push(result.reason)
    }
    return {revision,channel,approved:Boolean(row.snapshot),checked:files.length,reasons}
  })
}
