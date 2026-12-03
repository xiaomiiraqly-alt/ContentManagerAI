import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto'
import {readFileSync,mkdirSync,renameSync,openSync,writeFileSync,fsyncSync,closeSync,unlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {requireWorkspaceOwner} from './owner-access.mjs'
import {publicationSettingValue,readPublicationPair} from './publication-credentials.mjs'
import {registerApiConnections} from './api-connections.mjs'

const credential=/^(?:(?:MAX|VK|TELEGRAM)_TOKEN_[A-Z0-9_]+|TELEGRAM_OBSERVATION_SECRET_[A-Z0-9_]+|AI_GATEWAY_KEY_[A-Z0-9_]+|INTAKE_BOT_CREDENTIALS_JSON)$/
function aliases(env){return [...new Set((env.ROTATABLE_SECRET_ALIASES??'').split(',').map(s=>s.trim()).filter(s=>credential.test(s)))]}
function master(env){
  const key=Buffer.from(env.CONTENT_SECRET_MASTER_KEY??'','base64')
  if(key.length!==32)throw Object.assign(new Error('Ключ хранилища недоступен.'),{statusCode:503})
  return key
}
function vault(env){return resolve(env.FILE_ROOT||'./var/private','.credentials')}
function record(env,alias){
  try{return JSON.parse(readFileSync(join(vault(env),alias+'.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return {revision:0,version:0,active:null,staged:null,revoked:false,history:[]};throw e}
}
function cipher(env,alias,version,plain){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',master(env),iv)
  c.setAAD(Buffer.from(alias+'/'+version))
  const bytes=Buffer.concat([c.update(plain,'utf8'),c.final()])
  return {version,iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),bytes:bytes.toString('base64')}
}
function decipher(env,alias,item){
  const c=createDecipheriv('aes-256-gcm',master(env),Buffer.from(item.iv,'base64'))
  c.setAAD(Buffer.from(alias+'/'+item.version));c.setAuthTag(Buffer.from(item.tag,'base64'))
  return Buffer.concat([c.update(Buffer.from(item.bytes,'base64')),c.final()]).toString('utf8')
}
export function readManagedSecret(env,alias){
  const published=publicationSettingValue(env,alias)
  return published?published.value:readLegacySecret(env,alias)
}
function readLegacySecret(env,alias){
  if(!aliases(env).includes(alias))return env[alias]
  const r=record(env,alias)
  return r.revoked?undefined:r.active?decipher(env,alias,r.active):env[alias]
}
export function readChannelConnection(env,prefix,suffix){
  return readPublicationPair(env,prefix+'_'+suffix)??{
    token:readLegacySecret(env,prefix+'_TOKEN_'+suffix),target:env[prefix+'_TARGET_'+suffix]
  }
}
function summary(alias,r,env){
  return {alias,revision:r.revision,active:r.active?.version??null,staged:r.staged?.version??null,
    managedInPanel:Boolean(publicationSettingValue(env,alias)),configured:Boolean(readManagedSecret(env,alias)),revoked:r.revoked,history:r.history.slice(-12).reverse()}
}
function save(env,alias,r){
  const dir=vault(env),target=join(dir,alias+'.json'),tmp=join(dir,randomUUID()+'.tmp')
  mkdirSync(dir,{recursive:true,mode:0o700})
  try{const fd=openSync(tmp,'wx',0o600)
    try{writeFileSync(fd,JSON.stringify(r));fsyncSync(fd)}finally{closeSync(fd)}
    renameSync(tmp,target)
    // Windows supports flushing the file, but not a directory handle through Node.
    if(process.platform!=='win32'){
      const folder=openSync(dir,'r')
      try{fsyncSync(folder)}finally{closeSync(folder)}
    }
  }finally{try{unlinkSync(tmp)}catch(e){if(e.code!=='ENOENT')throw e}}
}
export function rotateSecret(env,alias,input,actor){
  if(!aliases(env).includes(alias))throw Object.assign(new Error('Подключение не разрешено оператором.'),{statusCode:403})
  master(env)
  const r=record(env,alias)
  if(publicationSettingValue(env,alias))throw Object.assign(new Error('Измените ключ во вкладке «Каналы публикаций».'),{statusCode:409})
  if(r.revision!==input.revision)throw Object.assign(new Error('Версия секрета изменилась.'),{statusCode:409})
  if(input.action==='stage'){
    if(alias==='INTAKE_BOT_CREDENTIALS_JSON'){
      try{z.record(z.string().regex(/^[A-Za-z0-9_-]{1,48}$/),z.strictObject({secret:z.string().min(24).max(256),token:z.string().min(1).max(256).optional()})).parse(JSON.parse(input.value))}
      catch{throw Object.assign(new Error('Проверьте формат учётных данных ботов.'),{statusCode:422})}
    }
    const next=cipher(env,alias,++r.version,input.value)
    if(decipher(env,alias,next)!==input.value)throw new Error('Проверка хранилища не пройдена.')
    r.staged=next
  }else if(input.action==='activate'){
    if(!r.staged)throw Object.assign(new Error('Подготовленная версия отсутствует.'),{statusCode:409})
    decipher(env,alias,r.staged)
    r.active=r.staged;r.staged=null;r.revoked=false
  }else{r.active=null;r.staged=null;r.revoked=true}
  r.revision++
  r.history.push({action:input.action,revision:r.revision,version:r.version,actor,at:new Date().toISOString()})
  save(env,alias,r)
  return summary(alias,r,env)
}
export function registerManagedSecrets(app,db,user,fail,env=process.env){
  registerApiConnections(app,db,user,fail,env)
  const url='/api/organizations/:id/managed-credentials'
  async function owner(tx,actor,org){
    await requireWorkspaceOwner(tx,actor,fail)
    if(!(await tx.execute(sql`SELECT 1 FROM organizations WHERE id=${org}`)).rowCount)fail(404,'Организация не найдена.')
  }
  app.get(url,async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{await owner(tx,actor,req.params.id)
      return {enabled:Buffer.from(env.CONTENT_SECRET_MASTER_KEY??'','base64').length===32,credentials:aliases(env).map(key=>summary(key,record(env,key),env))}
    })
  })
  app.put(url+'/:alias',async req=>{
    const actor=await user(req),alias=z.string().regex(credential).parse(req.params.alias)
    const input=z.discriminatedUnion('action',[
      z.strictObject({action:z.literal('stage'),revision:z.int().nonnegative(),value:z.string().min(1).max(12000)}),
      z.strictObject({action:z.enum(['activate','revoke']),revision:z.int().nonnegative()})]).parse(req.body)
    return db.transaction(async tx=>{await owner(tx,actor,req.params.id)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'credential:'+alias},0))`)
      return rotateSecret(env,alias,input,actor.id)
    })
  })
}
