import {readManagedSecret} from './managed-secrets.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
export const route=z.strictObject({organization:z.string().min(1),provider:z.enum(['telegram','max']),chat:z.string().min(1).max(200),
 secret:z.string().min(24).max(256),token:z.string().min(1).max(256).optional()})
const aliases=z.record(z.string().regex(/^[A-Za-z0-9_-]{1,48}$/),z.strictObject({secret:route.shape.secret,token:route.shape.token}))
export async function effectiveRoutes(db,env,org,provider){
  const legacy=z.array(route).max(128).parse(JSON.parse(env.INTAKE_BOT_ENDPOINTS_JSON||'[]'))
  const secrets=aliases.parse(JSON.parse(readManagedSecret(env,'INTAKE_BOT_CREDENTIALS_JSON')||'{}'))
  const {rows}=await db.execute(sql`SELECT chat_id,credential,enabled FROM intake_bot_routes WHERE org_id=${org} AND provider=${provider}`)
  return [...legacy.filter(r=>r.organization===org&&r.provider===provider&&!rows.some(x=>x.chat_id===r.chat)),
    ...rows.filter(r=>r.enabled && secrets[r.credential]).map(r=>({...secrets[r.credential],organization:org,provider,chat:r.chat_id}))]
}
export function registerBotSettings(app,db,user,access,fail,env=process.env){
  const path='/api/organizations/:org/intake-bot-settings'
  async function owner(tx,actor,org){await access(tx,actor,org,true)
    if(!(await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id} AND role='admin' FOR SHARE`)).rowCount)fail(403,'Настройки доступны администратору.')}
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.org
    return db.transaction(async tx=>{await owner(tx,actor,org)
      return {aliases:Object.keys(aliases.parse(JSON.parse(readManagedSecret(env,'INTAKE_BOT_CREDENTIALS_JSON')||'{}'))),rows:(await tx.execute(sql`SELECT provider,chat_id,credential,enabled,revision FROM intake_bot_routes WHERE org_id=${org} ORDER BY provider,chat_id`)).rows}
    })
  })
  app.put(path,async req=>{
    const actor=await user(req),org=req.params.org
    const v=z.strictObject({provider:route.shape.provider,chat:route.shape.chat,credential:z.string().max(48),enabled:z.boolean(),revision:z.int().nonnegative()}).parse(req.body)
    return db.transaction(async tx=>{await owner(tx,actor,org)
      if(!Object.hasOwn(aliases.parse(JSON.parse(readManagedSecret(env,'INTAKE_BOT_CREDENTIALS_JSON')||'{}')),v.credential))fail(422,'Выберите настроенный комплект доступа.')
      const result=v.revision?await tx.execute(sql`UPDATE intake_bot_routes SET credential=${v.credential},enabled=${v.enabled},revision=revision+1
        WHERE org_id=${org} AND provider=${v.provider} AND chat_id=${v.chat} AND revision=${v.revision} RETURNING revision`):
        await tx.execute(sql`INSERT INTO intake_bot_routes VALUES(${org},${v.provider},${v.chat},${v.credential},${v.enabled},1) ON CONFLICT DO NOTHING RETURNING revision`)
      if(!result.rowCount)fail(409,'Настройка изменилась. Обновите список.')
      return result.rows[0]
    })
  })
}
