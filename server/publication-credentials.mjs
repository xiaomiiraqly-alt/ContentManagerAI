import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync,openSync,closeSync,fsyncSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {encryptConnection,decryptConnection} from './connection-encryption.mjs'

const publicationSetting=/^(VK|MAX|TELEGRAM)_(TOKEN|TARGET)_([A-Z0-9_-]{1,100})$/
function location(env,key){
  const directory=resolve(env.FILE_ROOT||'./var/private','.publication-keys')
  return join(directory,createHash('sha256').update(key).digest('hex')+'.json')
}
export function publicationCredential(env,key){
  try{return JSON.parse(readFileSync(location(env,key),'utf8'))}
  catch(error){if(error.code==='ENOENT')return null;throw error}
}
export function publicationSettingValue(env,alias){
  const match=publicationSetting.exec(alias)
  if(!match)return null
  const key=match[1]+'_'+match[3],row=publicationCredential(env,key)
  if(!row)return null
  if(!row.encrypted)return {value:undefined}
  const value=match[2]==='TARGET'?row.target:decryptConnection(env,key+'/'+row.target,row.encrypted)
  return {value}
}
export function readPublicationPair(env,key){
  const row=publicationCredential(env,key)
  if(!row)return null
  if(!row.encrypted)return {target:null,token:null}
  return {target:row.target,token:decryptConnection(env,key+'/'+row.target,row.encrypted)}
}
export function savePublicationCredential(env,key,revision,target,token){
  const path=location(env,key),dir=dirname(path),temporary=join(dir,randomUUID()+'.tmp')
  const encrypted=token?encryptConnection(env,key+'/'+target,token):null
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=openSync(temporary,'wx',0o600)
  try{
    try{writeFileSync(file,JSON.stringify({revision,target,encrypted}));fsyncSync(file)}finally{closeSync(file)}
    renameSync(temporary,path)
    if(process.platform!=='win32'){
      const folder=openSync(dir,'r')
      try{fsyncSync(folder)}finally{closeSync(folder)}
    }
  }finally{try{unlinkSync(temporary)}catch(error){if(error.code!=='ENOENT')throw error}}
}
