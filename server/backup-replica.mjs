import {constants} from 'node:fs'
import {copyFile,link,open,readFile,readdir,realpath,stat,unlink} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import {randomUUID} from 'node:crypto'
const archive=/^contentmanager-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z)\.enc$/
export async function independentMount(source,destination){
  if(!isAbsolute(destination))throw Error('Для резервной площадки укажите абсолютную точку монтирования.')
  const target=await realpath(destination),local=await stat(source),remote=await stat(target)
  const mounts=(await readFile('/proc/self/mountinfo','utf8')).split('\n').map(l=>l.split(' ')[4]?.replace(/\\([0-7]{3})/g,(_,n)=>String.fromCharCode(parseInt(n,8))))
  if(!remote.isDirectory() || !mounts.includes(target) || local.dev===remote.dev || target==='/')throw Error('Второй носитель не смонтирован как отдельная файловая система.')
  return target
}
export async function rotateBackup(dir,now,days=30){
  const cutoff=new Date(now.getTime()-days*86400000).toISOString().replaceAll(':','-')
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const match=archive.exec(entry.name)
    if(entry.isFile() && match && match[1]<cutoff){
      await unlink(join(dir,entry.name))
      await unlink(join(dir,entry.name+'.release.json')).catch(e=>{if(e.code!=='ENOENT')throw e})
    }
  }
}
export async function replicateBackup(source,name,destination,verify,now){
  if(!archive.test(name))throw Error('Некорректное имя копии.')
  const target=await independentMount(source,destination)
  const directory=await open(target,constants.O_DIRECTORY|constants.O_NOFOLLOW)
  const root='/proc/self/fd/'+directory.fd
  const temp=join(root,'.cm-replica-'+randomUUID()+'.part')
  try{
    // Keep an open directory handle so a disconnected mount cannot redirect writes.
    const real=await stat(target),held=await directory.stat()
    if(real.dev!==held.dev || real.ino!==held.ino || real.dev===(await stat(source)).dev)throw Error('Точка монтирования изменилась.')
    await copyFile(join(source,name),temp,constants.COPYFILE_EXCL)
    const file=await open(temp,'r')
    try{await file.sync()}finally{await file.close()}
    // Verification runs in a child; use the parent's pinned directory handle.
    await verify('/proc/'+process.pid+'/fd/'+directory.fd+'/'+temp.split('/').at(-1))
    await link(temp,join(root,name))
    await directory.sync()
    await rotateBackup(root,now)
    await directory.sync()
  }finally{try{await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e})}finally{await directory.close()}}
}

export async function replicatePassport(source,filename,destination,verify){
  const archiveName=filename.replace(/\.release\.json$/,'')
  if(!archive.test(archiveName)||archiveName===filename)throw Error('Некорректное имя паспорта.')
  const target=await independentMount(source,destination)
  const directory=await open(target,constants.O_DIRECTORY|constants.O_NOFOLLOW)
  const root='/proc/'+process.pid+'/fd/'+directory.fd,temp=join(root,'.cm-passport-'+randomUUID()+'.part')
  try{
    if((await directory.stat()).dev===(await stat(source)).dev)throw Error('Независимый носитель недоступен.')
    await copyFile(join(source,filename),temp,constants.COPYFILE_EXCL)
    const disk=await open(temp,'r');try{await disk.sync()}finally{await disk.close()}
    await verify(temp)
    await link(temp,join(root,filename));await directory.sync()
  }finally{try{await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e})}finally{await directory.close()}}
}
