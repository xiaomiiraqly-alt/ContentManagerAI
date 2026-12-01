import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const config=z.array(z.strictObject({organization:z.string().min(1),provider:z.enum(['telegram','max']),
  chat:z.string().min(1),secret:z.string().min(24).max(256)})).max(128)
const digest=v=>createHash('sha256').update(v).digest()
const identifier=value=>typeof value==='string'?value.slice(0,200):Number.isSafeInteger(value)?String(value):''
function envelope(provider,input){
  if(provider==='telegram'){
    const m=input?.message
    return {chat:identifier(m?.chat?.id),message:identifier(m?.message_id),text:m?.text??m?.caption??'',
      sender:identifier(m?.from?.id),attachments:[m?.document,m?.video,m?.audio,m?.voice,m?.photo?.at(-1)].filter(Boolean)
        .map(a=>({type:a.mime_type||'media',name:a.file_name||'',reference:identifier(a.file_id)}))}
  }
  const m=input?.message
  if(input?.update_type!=='message_created')return {}
  return {chat:identifier(m?.recipient?.chat_id??m?.recipient?.user_id),message:identifier(m?.body?.mid),text:m?.body?.text??'',
    sender:identifier(m?.sender?.user_id),attachments:(Array.isArray(m?.body?.attachments)?m.body.attachments:[]).slice(0,10)
      .map(a=>({type:String(a.type||'media').slice(0,64),name:String(a.filename||'').slice(0,300),reference:identifier(a.payload?.fileId??a.payload?.photo_id)}))}
}
export function registerIntakeBots(app,db,fail,env=process.env){
  app.post('/api/intake-bots/:org/:provider',{bodyLimit:1024*1024,config:{intakeBot:true}},async req=>{
    const provider=z.enum(['telegram','max']).parse(req.params.provider),org=req.params.org
    let routes
    try{routes=config.parse(JSON.parse(env.INTAKE_BOT_ENDPOINTS_JSON||'[]'))}catch{fail(503,'Некорректная настройка приёма сообщений.')}
    const key=req.headers[provider==='telegram'?'x-telegram-bot-api-secret-token':'x-max-bot-api-secret']
    const permitted=routes.filter(r=>r.organization===org && r.provider===provider && typeof key==='string' && timingSafeEqual(digest(r.secret),digest(key)))
    if(!permitted.length)fail(403,'Приём сообщений недоступен.')
    const msg=envelope(provider,req.body)
    if(!msg.message)return {accepted:false}
    if(!permitted.some(r=>r.chat===msg.chat))fail(403,'Этот чат не подключён.')
    const body=String(msg.text).slice(0,20000)
    if(!body.trim() && !msg.attachments.length)return {accepted:false}
    return db.transaction(async tx=>{
      const key=[org,provider,msg.chat,msg.message].join('/')
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`)
      const existing=(await tx.execute(sql`SELECT material_id FROM intake_bot_receipts WHERE org_id=${org} AND provider=${provider}
        AND chat_id=${msg.chat} AND message_id=${msg.message}`)).rows[0]
      if(existing)return {accepted:true,id:existing.material_id}
      const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} AND platform=${provider}`)).rows[0]
      if(!channel)fail(422,'Канал организации недоступен.')
      const id=randomUUID(),title=(body.trim().split('\n')[0]||msg.attachments[0]?.name||'Вложение из чата').slice(0,180)
      const content={organization:org,title,body,date:'',time:'',status:'draft',placed:[],platforms:[provider],intake:true,
        intakeOrigin:{provider,chat:msg.chat,message:msg.message,sender:msg.sender,attachments:msg.attachments}}
      await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content) VALUES(${id},${org},${title},${body},${JSON.stringify(content)}::jsonb)`)
      await tx.execute(sql`INSERT INTO intake_bot_receipts VALUES(${org},${provider},${msg.chat},${msg.message},${id})`)
      return {accepted:true,id}
    })
  })
}
