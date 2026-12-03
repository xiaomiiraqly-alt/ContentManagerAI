import {intakeCredentials} from './intake-credentials.mjs'
import {requireOrganizationOwner} from './owner-access.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

const credential=z.string().regex(/^[A-Za-z0-9_-]{1,48}$/)

async function routes(db,org=null,chat=null){
  return (await db.execute(sql`SELECT org_id,chat_id,credential,enabled,revision FROM intake_bot_routes WHERE provider='telegram'
    AND ${org?sql`org_id=${org}`:sql`true`} AND ${chat?sql`chat_id=${chat}`:sql`true`} ORDER BY org_id,chat_id`)).rows
}
function activeRoutes(rows,{aliases,legacy},org,chat){
  return [...legacy.filter(r=>(!org||r.organization===org)&&(!chat||r.chat===chat)&&!rows.some(x=>x.org_id===r.organization&&x.chat_id===r.chat)),
    ...rows.filter(r=>r.enabled && aliases[r.credential]).map(r=>({...aliases[r.credential],organization:r.org_id,provider:'telegram',chat:r.chat_id}))]
}
function availableCredentials(rows,config){
  const active=activeRoutes(rows,config,null,null)
  return Object.keys(config.aliases).filter(alias=>!active.length||active.some(bot=>
    bot.secret===config.aliases[alias].secret && (!bot.token||!config.aliases[alias].token||bot.token===config.aliases[alias].token)))
}
export async function effectiveRoutes(db,env,org,provider,chat=null){
  if(provider!=='telegram')return []
  return activeRoutes(await routes(db,org,chat),await intakeCredentials(db,env),org,chat)
}
export function registerBotSettings(app,db,user,fail,env=process.env){
  const path='/api/organizations/:org/intake-bot-settings'
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.org
    return db.transaction(async tx=>{
      await requireOrganizationOwner(tx,actor,org,fail)
      const config=await intakeCredentials(tx,env),rows=await routes(tx)
      const available=availableCredentials(rows,config)
      const managed=rows.filter(r=>r.org_id===org).map(r=>({provider:'telegram',chat_id:r.chat_id,credential:r.credential,
        enabled:r.enabled,revision:r.revision,configured:Boolean(config.aliases[r.credential])}))
      for(const item of config.legacy.filter(r=>r.organization===org)){
        if(!managed.some(r=>r.chat_id===item.chat))managed.push({provider:'telegram',chat_id:item.chat,enabled:true,configured:true,legacy:true})
      }
      return {aliases:available,rows:managed}
    })
  })
  app.put(path,async req=>{
    const actor=await user(req),org=req.params.org
    const v=z.strictObject({provider:z.literal('telegram'),chat:z.string().trim().regex(/^-?[1-9]\d{0,18}$/),
      credential,enabled:z.boolean(),revision:z.int().nonnegative()}).parse(req.body)
    return db.transaction(async tx=>{
      await requireOrganizationOwner(tx,actor,org,fail)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('intake-telegram-routes'))`)
      const config=await intakeCredentials(tx,env),rows=await routes(tx)
      if(v.enabled){
        if(!Object.hasOwn(config.aliases,v.credential))fail(422,'Выберите настроенное подключение Telegram.')
        if(activeRoutes(rows,config,null,null).some(r=>r.chat===v.chat && r.organization!==org))
          fail(409,'Этот чат уже принимает сообщения в другой организации.')
        if(!availableCredentials(rows,config).includes(v.credential))
          fail(409,'Для приёма уже выбран другой бот. Обновите подключения.')
      }
      const result=v.revision?await tx.execute(sql`UPDATE intake_bot_routes SET credential=${v.credential},enabled=${v.enabled},revision=revision+1
        WHERE org_id=${org} AND provider='telegram' AND chat_id=${v.chat} AND revision=${v.revision} RETURNING revision`):
        await tx.execute(sql`INSERT INTO intake_bot_routes VALUES(${org},'telegram',${v.chat},${v.credential},${v.enabled},1) ON CONFLICT DO NOTHING RETURNING revision`)
      if(!result.rowCount)fail(409,'Настройка изменилась. Обновите список.')
      return result.rows[0]
    })
  })
}
