import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto'
import {openSync,closeSync,writeFileSync,fsyncSync,readFileSync,linkSync,mkdirSync,unlinkSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'

const unavailable=()=>Object.assign(new Error('Не удалось открыть серверное хранилище подключений.'),{statusCode:503})

function syncDirectory(path){
  if(process.platform==='win32')return
  const folder=openSync(path,'r')
  try{fsyncSync(folder)}finally{closeSync(folder)}
}

function serverKey(env,source,create){
  if(source==='operator'){
    const key=Buffer.from(env.CONTENT_SECRET_MASTER_KEY||'','base64')
    if(key.length!==32)throw unavailable()
    return key
  }
  const dir=resolve(env.FILE_ROOT||'./var/private','.api-keys'),path=join(dir,'master.key')
  try{
    const value=readFileSync(path)
    if(value.length!==32)throw unavailable()
    return value
  }catch(e){if(e.code!=='ENOENT'||!create)throw unavailable()}
  if(mkdirSync(dir,{recursive:true,mode:0o700}))syncDirectory(dirname(dir))
  const tmp=join(dir,randomUUID()+'.tmp')
  const fd=openSync(tmp,'wx',0o600)
  try{
    try{writeFileSync(fd,randomBytes(32));fsyncSync(fd)}finally{closeSync(fd)}
    // Make a completely written key visible once, even if two processes initialise the vault.
    try{linkSync(tmp,path)}catch(e){if(e.code!=='EEXIST')throw e}
    syncDirectory(dir)
  }finally{unlinkSync(tmp)}
  return serverKey(env,source,false)
}

export function encryptConnection(env,binding,value){
  const source=env.CONTENT_SECRET_MASTER_KEY?'operator':'file'
  const key=serverKey(env,source,true),iv=randomBytes(12)
  try{
    const cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from(binding))
    const bytes=Buffer.concat([cipher.update(value,'utf8'),cipher.final()])
    return {source,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),bytes:bytes.toString('base64')}
  }finally{key.fill(0)}
}

export function decryptConnection(env,binding,value){
  const key=serverKey(env,value.source,false)
  try{
    const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(value.iv,'base64'))
    cipher.setAAD(Buffer.from(binding));cipher.setAuthTag(Buffer.from(value.tag,'base64'))
    return Buffer.concat([cipher.update(Buffer.from(value.bytes,'base64')),cipher.final()]).toString('utf8')
  }catch{throw unavailable()}finally{key.fill(0)}
}
