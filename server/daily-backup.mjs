import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {link, mkdtemp, open, realpath, unlink, rmdir, readdir} from 'node:fs/promises'
import {join, isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'

const project=fileURLToPath(new URL('../',import.meta.url))
const crypt=fileURLToPath(new URL('./backup-archive.mjs',import.meta.url))
const command=(program,args,output)=>new Promise((resolve,reject)=>{
  const child=spawn(program,args,{cwd:project,stdio:['ignore',output??'pipe','inherit']})
  let text=''
  child.stdout?.setEncoding('utf8').on('data',part=>{text+=part})
  child.on('error',reject)
  child.on('close',code=>code===0?resolve(text.trim()):reject(new Error(program+' завершился с кодом '+code)))
})

export async function dailyBackup(directory,{run=command,now=new Date()}={}){
  if(!directory || !isAbsolute(directory))throw new Error('Укажите абсолютный путь к хранилищу резервных копий')
  if(!/^[a-f0-9]{64}$/i.test(process.env.BACKUP_KEY_HEX??''))throw new Error('Требуется ключ BACKUP_KEY_HEX')
  const root=await realpath(directory)
  const compose=(...args)=>run('docker',['compose',...args])
  const services=['db','api','worker']
  const active=(await compose('ps','--services','--status','running')).split(/\s+/)
  if(!services.every(service=>active.includes(service)))throw new Error('Для плановой копии требуются работающие db, api и worker')
  const dbId=await compose('ps','-q','db')
  if(!/^[a-f0-9]{12,64}$/i.test(dbId))throw new Error('Не удалось определить контейнер PostgreSQL')
  const work=await mkdtemp(join(process.env.BACKUP_WORK_DIR || tmpdir(),'.cm-backup-'))
  const plain=join(work,'archive.tar'),sealed=join(root,'.cm-'+randomUUID()+'.enc')
  const name='contentmanager-'+now.toISOString().replaceAll(':','-')+'.enc'
  try{
    const archive=await open(plain,'wx',0o600)
    try{
      try{
        await compose('stop','-t','120','worker','api')
        await compose('stop','-t','120','db')
        const stopped=await run('docker',['inspect','--format','{{.State.Status}} {{.State.ExitCode}}',dbId])
        if(stopped!=='exited 0')throw new Error('PostgreSQL не подтвердил штатную остановку')
        await run('docker',['compose','run','--rm','--no-deps','-T','snapshot'],archive.fd)
        await archive.sync()
      }finally{
        for(const service of services)await compose('up','-d','--no-build','--no-recreate','--no-deps','--wait',service)
      }
    }finally{await archive.close()}
    await run(process.execPath,[crypt,'encrypt',plain,sealed])
    await run(process.execPath,[crypt,'verify',sealed])
    await link(sealed,join(root,name))
    const cutoff=new Date(now.getTime()-30*86400000).toISOString().replaceAll(':','-')
    for(const entry of await readdir(root,{withFileTypes:true})){
      const match=/^contentmanager-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z)\.enc$/.exec(entry.name)
      if(entry.isFile() && match && match[1]<cutoff)await unlink(join(root,entry.name))
    }
    return name
  }finally{
    for(const path of [plain,sealed])await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error})
    await rmdir(work)
  }
}

if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]){
  console.log(await dailyBackup(process.env.BACKUP_DIR))
}
