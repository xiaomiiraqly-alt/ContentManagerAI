import {randomBytes} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {botAlias,botBinding,intakeCredentials} from './intake-credentials.mjs'
import {encryptConnection} from './connection-encryption.mjs'
import {requireWorkspaceOwner} from './owner-access.mjs'

const revision=z.int().nonnegative()
const token=z.string().regex(/^[0-9]{1,20}:[A-Za-z0-9_-]{16,230}$/)
const webhookSecret=/^[A-Za-z0-9_-]{1,256}$/
const emptyAccount=alias=>({alias,revision:0,configured:false,webhookUrl:''})

function webhookTarget(req,env){
  const canonical=(env.PUBLIC_HOST||'').trim().toLowerCase()
  const host=canonical?canonical.replace(/^https:\/\//,'').replace(/\/$/,''):(req.headers.host||'').toLowerCase()
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}(?::(?:443|80|88|8443))?$/.test(host))return ''
  const url=new URL('https://'+host+'/api/intake-bots/telegram')
  if(/\.(?:localhost|local|internal)$/.test(url.hostname))return ''
  return url.href
}

async function saveAccount(tx,alias,encrypted,webhookUrl){
  return (await tx.execute(sql`INSERT INTO intake_api_credentials(alias,revision,encrypted,webhook_url)
    VALUES(${alias},1,${encrypted?JSON.stringify(encrypted):null}::jsonb,${webhookUrl||null})
    ON CONFLICT(alias) DO UPDATE SET encrypted=excluded.encrypted,webhook_url=excluded.webhook_url,
      revision=intake_api_credentials.revision+1 RETURNING revision`)).rows[0].revision
}

export function registerApiConnections(app,db,user,fail,env=process.env,transport=fetch){
  const path='/api/connections/telegram'
  app.get(path,async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      await requireWorkspaceOwner(tx,actor,fail)
      const {accounts}=await intakeCredentials(tx,env)
      return {accounts:accounts.length?accounts:[emptyAccount('telegram')],target:webhookTarget(req,env)}
    })
  })
  async function change(req,input,action){
    const actor=await user(req),alias=botAlias.parse(req.params.alias)
    return db.transaction(async tx=>{
      await requireWorkspaceOwner(tx,actor,fail)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('intake-telegram-routes'))`)
      const {aliases,accounts}=await intakeCredentials(tx,env)
      const account=accounts.find(row=>row.alias===alias)||(!accounts.length&&alias==='telegram'?emptyAccount(alias):null)
      if(!account)fail(404,'Подключение бота не найдено.')
      if(account.revision!==input.revision)fail(409,'Подключение уже изменилось. Обновите сведения о боте.')
      return action(tx,alias,account,aliases[alias])
    })
  }
  app.put(path+'/:alias',async req=>{
    const parsed=z.strictObject({revision,token}).safeParse(req.body)
    if(!parsed.success)fail(422,'Введите полный токен, полученный от BotFather.')
    return change(req,parsed.data,async(tx,alias,account,current)=>{
      const unchanged=parsed.data.token===current?.token && webhookSecret.test(current.secret)
      const value={token:parsed.data.token,secret:unchanged?current.secret:randomBytes(32).toString('base64url')}
      const url=unchanged?account.webhookUrl:''
      const next=await saveAccount(tx,alias,encryptConnection(env,botBinding(alias),JSON.stringify(value)),url)
      return {alias,revision:next,configured:true,webhookUrl:url}
    })
  })
  app.delete(path+'/:alias',async req=>change(req,z.strictObject({revision}).parse(req.body),async(tx,alias)=>{
    const next=await saveAccount(tx,alias,null,'')
    return {...emptyAccount(alias),revision:next}
  }))
  app.post(path+'/:alias/webhook',async req=>{
    const input=z.strictObject({revision,url:z.string().max(2048)}).parse(req.body)
    return change(req,input,async(tx,alias,account,current)=>{
      const target=webhookTarget(req,env)
      if(!target||input.url!==target||req.headers.origin!==new URL(target).origin)
        fail(422,'Откройте панель по её публичному HTTPS-адресу и проверьте адрес приёма.')
      if(!current || !token.safeParse(current.token).success)fail(422,'Сначала сохраните токен от BotFather.')
      if(!webhookSecret.test(current.secret))fail(422,'Сохраните токен заново для создания секрета приёма.')
      const encrypted=encryptConnection(env,botBinding(alias),JSON.stringify(current))
      let registered=false
      try{
        const result=await transport('https://api.telegram.org/bot'+current.token+'/setWebhook',{
          method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
          body:JSON.stringify({url:target,secret_token:current.secret,allowed_updates:['message','channel_post'],drop_pending_updates:false})
        })
        const response=result.ok && await result.json()
        registered=response?.ok===true && response.result===true
      }catch{}
      if(!registered)fail(502,'Telegram не подтвердил регистрацию. Проверьте токен и доступность HTTPS-адреса панели, затем повторите.')
      const next=await saveAccount(tx,alias,encrypted,target)
      return {alias,revision:next,configured:true,webhookUrl:target}
    })
  })
}
