import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

import {effectiveRoutes} from './intake-bot-settings.mjs'
import {botTransport} from './intake-bot-transport.mjs'
import {writeFile,rm,statfs} from 'node:fs/promises'
import {resolve,join} from 'node:path'

const digest=v=>createHash('sha256').update(v).digest()
const identifier=value=>typeof value==='string'?value.slice(0,200):Number.isSafeInteger(value)?String(value):''
function envelope(provider,input){
  if(provider==='telegram'){
    const m=input?.message
    return {chat:identifier(m?.chat?.id),message:identifier(m?.message_id),text:m?.text??m?.caption??'',
      reply:identifier(m?.reply_to_message?.message_id),sender:identifier(m?.from?.id),attachments:[m?.document,m?.video,m?.audio,m?.voice,m?.photo?.at(-1)].filter(Boolean)
        .map(a=>({type:a.mime_type||'media',name:a.file_name||'',reference:identifier(a.file_id)}))}
  }
  const m=input?.message
  if(input?.update_type!=='message_created')return {}
  return {chat:identifier(m?.recipient?.chat_id??m?.recipient?.user_id),message:identifier(m?.body?.mid),text:m?.body?.text??'',
    reply:identifier(m?.link?.message?.mid??m?.link?.mid),sender:identifier(m?.sender?.user_id),attachments:(Array.isArray(m?.body?.attachments)?m.body.attachments:[]).slice(0,10)
      .map(a=>({url:a.payload?.url,type:String(a.type||'media').slice(0,64),name:String(a.filename||'').slice(0,300),reference:identifier(a.payload?.fileId??a.payload?.photo_id)}))}
}
export function registerIntakeBots(app,db,fail,env=process.env,transport=botTransport()){
  app.post('/api/intake-bots/:org/:provider',{bodyLimit:1024*1024,config:{intakeBot:true}},async req=>{
    const provider=z.enum(['telegram','max']).parse(req.params.provider),org=req.params.org
    let routes
    try{routes=await effectiveRoutes(db,env,org,provider)}catch{fail(503,'Некорректная настройка приёма сообщений.')}
    const key=req.headers[provider==='telegram'?'x-telegram-bot-api-secret-token':'x-max-bot-api-secret']
    const permitted=routes.filter(r=>r.organization===org && r.provider===provider && typeof key==='string' && timingSafeEqual(digest(r.secret),digest(key)))
    if(!permitted.length)fail(403,'Приём сообщений недоступен.')
    const msg=envelope(provider,req.body)
    if(!msg.message)return {accepted:false}
    const configuration=permitted.find(r=>r.chat===msg.chat)
    if(!configuration)fail(403,'Этот чат не подключён.')
    const body=String(msg.text).slice(0,20000)
    if(!body.trim() && !msg.attachments.length)return {accepted:false}
    const files=[],root=resolve(env.FILE_ROOT||'./var/private')
    try{return await db.transaction(async tx=>{
      const key=[org,provider,msg.chat,msg.message].join('/')
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`)
      const existing=(await tx.execute(sql`SELECT material_id FROM intake_bot_receipts WHERE org_id=${org} AND provider=${provider}
        AND chat_id=${msg.chat} AND message_id=${msg.message}`)).rows[0]
      if(existing)return {accepted:true,id:existing.material_id}
      const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} AND split_part(platform,'~',1)=${provider} ORDER BY (platform=${provider}) DESC,id LIMIT 1`)).rows[0]
      if(!channel)fail(422,'Канал организации недоступен.')
      const id=randomUUID(),title=(body.trim().split('\n')[0]||msg.attachments[0]?.name||'Вложение из чата').slice(0,180)
      const assetIds=[]
      for(const file of msg.attachments){
        if(!configuration.token)fail(503,'Для приёма оригиналов настройте токен бота.')
        const free=await statfs(root)
        if(free.bavail*free.bsize<84*1024*1024)fail(507,'Недостаточно места в карантине.')
        const bytes=await transport.download(provider,configuration.token,file),asset=randomUUID()
        if(!bytes.length || bytes.length>20*1024*1024)fail(413,'Превышен размер оригинала бота.')
        const ext=({'image/jpeg':'jpg','image/png':'png','video/mp4':'mp4','audio/ogg':'ogg','image':'jpg','video':'mp4','audio':'ogg'})[file.type]||'bin'
        const name=(file.name||('Вложение.'+ext)).split(/[\\/]/).at(-1).slice(0,200)
        const dest=join(root,asset)
        await writeFile(dest,bytes,{flag:'wx',mode:0o600});files.push(dest)
        await tx.execute(sql`INSERT INTO assets(id,org_id,name,bytes,sha256) VALUES(${asset},${org},${name},${bytes.length},${createHash('sha256').update(bytes).digest('hex')})`)
        assetIds.push(asset)
      }
      const content={organization:org,title,body,date:'',time:'',status:'draft',placed:[],platforms:[channel.platform],intake:true,
        intakeAssetIds:assetIds,intakeAssetId:assetIds[0]??null,intakeOrigin:{provider,chat:msg.chat,message:msg.message,sender:msg.sender,attachments:msg.attachments.map(({url,...a})=>a)}}
      await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content) VALUES(${id},${org},${title},${body},${JSON.stringify(content)}::jsonb)`)
      await tx.execute(sql`INSERT INTO intake_bot_receipts VALUES(${org},${provider},${msg.chat},${msg.message},${id})`)
      if(msg.reply && body.trim())await tx.execute(sql`UPDATE intake_bot_questions q SET reply=${body},answered_at=now() FROM intake_bot_receipts r
        WHERE r.material_id=q.material_id AND r.org_id=${org} AND r.provider=${provider} AND r.chat_id=${msg.chat}
        AND q.external_id=${msg.reply} AND q.state='sent' AND q.reply IS NULL`)
      return {accepted:true,id}
    })}catch(error){await Promise.all(files.map(path=>rm(path,{force:true})));throw error}
  })
}
