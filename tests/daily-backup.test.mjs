import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises'
import {writeSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dailyBackup} from '../server/daily-backup.mjs'

test('daily snapshot restores services on failure and rotates only after verification',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cm-daily-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const priorKey=process.env.BACKUP_KEY_HEX
  process.env.BACKUP_KEY_HEX=randomBytes(32).toString('hex')
  t.after(()=>{if(priorKey===undefined)delete process.env.BACKUP_KEY_HEX;else process.env.BACKUP_KEY_HEX=priorKey})
  const now=new Date('2026-12-01T04:00:00Z')
  const expired='contentmanager-2026-10-25T04-00-00.000Z.enc'
  const other='personal.enc'
  for(const name of [expired,other])await writeFile(join(root,name),'keep')
  const starts=[]
  let exitStatus='exited 137'
  const run=async(program,args,fd)=>{
    if(program!=='docker')return promisify(execFile)(program,args)
    if(args.includes('--services'))return 'db\napi\nworker'
    if(args.includes('-q'))return 'a'.repeat(64)
    if(args[0]==='inspect')return exitStatus
    if(args[1]==='up'){
      assert.deepEqual(args.slice(2,-1),['-d','--no-build','--no-recreate','--no-deps','--wait'])
      starts.push(args.at(-1))
    }
    if(args.includes('snapshot'))writeSync(fd,'snapshot fixture')
    return ''
  }
  await assert.rejects(dailyBackup(root,{run,now}),/PostgreSQL/)
  assert.deepEqual(starts,['db','api','worker'])
  assert.deepEqual((await readdir(root)).sort(),[expired,other])
  exitStatus='exited 0'
  const archive=await dailyBackup(root,{run,now})
  assert.deepEqual((await readdir(root)).sort(),[archive,other])
  assert.deepEqual(starts.slice(3),['db','api','worker'])
  await promisify(execFile)(process.execPath,['server/backup-archive.mjs','decrypt',join(root,archive),join(root,'copy')])
  assert.equal(await readFile(join(root,'copy'),'utf8'),'snapshot fixture')
})

test('independent mount confirms the transferred ciphertext before retention',async t=>{
  const {independentMount,replicateBackup}=await import('../server/backup-replica.mjs')
  const root=await mkdtemp(join(tmpdir(),'cm-replica-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  if(process.platform!=='linux'){
    await assert.rejects(independentMount(root,root))
    return t.skip('Проверка второго смонтированного носителя требует Linux с /proc/self/mountinfo.')
  }
  await assert.rejects(independentMount(root,root),/не смонтирован/)
  const destination='/dev/shm'
  try{await independentMount(root,destination)}catch{return t.skip('requires an independent writable tmpfs')}
  const filename='contentmanager-'+new Date().toISOString().replaceAll(':','-')+'.enc',dst=join(destination,filename)
  const env={...process.env,BACKUP_KEY_HEX:randomBytes(32).toString('hex')},crypt='server/backup-archive.mjs'
  const exec=promisify(execFile)
  const source=join(root,'input')
  await writeFile(source,'coordinated database and originals')
  await exec(process.execPath,[crypt,'encrypt',source,join(root,filename)],{env})
  // Far-past test cutoff preserves every other archive on the shared tmpfs.
  const date=new Date('1970-01-01')
  await assert.rejects(replicateBackup(root,filename,destination,async()=>{throw Error('failed authentication')},date))
  await assert.rejects(readFile(dst),{code:'ENOENT'})
  t.after(()=>rm(dst,{force:true}))
  await replicateBackup(root,filename,destination,p=>exec(process.execPath,[crypt,'verify',p],{env}),date)
  assert.deepEqual(await readFile(dst),await readFile(join(root,filename)))
})
