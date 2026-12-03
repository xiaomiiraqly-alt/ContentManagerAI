import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {readManagedSecret} from './managed-secrets.mjs'
import {decryptConnection} from './connection-encryption.mjs'

export const botAlias=z.string().regex(/^[A-Za-z0-9_-]{1,48}$/).refine(alias=>!Object.hasOwn(Object.prototype,alias))
const secret=z.string().min(24).max(256),token=z.string().min(1).max(256).optional()
const credentials=z.strictObject({secret,token})
const endpoint=z.object({organization:z.string().min(1),provider:z.enum(['telegram','max']),chat:z.string().min(1).max(200),secret,token})
export const botBinding=alias=>'telegram-intake/'+alias

export async function intakeCredentials(db,env){
  const saved=(await db.execute(sql`SELECT alias,revision,encrypted,webhook_url FROM intake_api_credentials ORDER BY alias`)).rows
  const configured=z.record(botAlias,credentials).parse(JSON.parse(readManagedSecret(env,'INTAKE_BOT_CREDENTIALS_JSON')||'{}'))
  const endpoints=z.array(endpoint).max(128).parse(JSON.parse(env.INTAKE_BOT_ENDPOINTS_JSON||'[]')).filter(row=>row.provider==='telegram')
  if(!Object.keys(configured).length && endpoints.length && endpoints.every(row=>row.secret===endpoints[0].secret && row.token===endpoints[0].token)){
    configured.telegram={secret:endpoints[0].secret,token:endpoints[0].token}
  }
  const aliases=Object.assign(Object.create(null),configured)
  for(const row of saved){
    if(row.encrypted)aliases[row.alias]=credentials.parse(JSON.parse(decryptConnection(env,botBinding(row.alias),row.encrypted)))
    else delete aliases[row.alias]
  }
  const legacy=endpoints.flatMap(row=>{
    const match=Object.keys(configured).find(alias=>configured[alias].secret===row.secret && configured[alias].token===row.token)
    if(!match)return [row]
    return aliases[match]?[{...row,...aliases[match]}]:[]
  })
  return {aliases,legacy,accounts:[...new Set([...Object.keys(configured),...saved.map(row=>row.alias)])].sort().map(alias=>{
    const row=saved.find(item=>item.alias===alias)
    return {alias,revision:row?.revision||0,configured:!!aliases[alias]?.token,webhookUrl:row?.webhook_url||''}
  })}
}
