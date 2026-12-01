import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const dir=await mkdtemp(join(tmpdir(),'cm-archive-'))
const key=randomBytes(32).toString('hex')
const run=(mode,input,output,secret=key)=>promisify(execFile)(process.execPath,
  ['server/backup-archive.mjs',mode,join(dir,input),join(dir,output)],{env:{...process.env,BACKUP_KEY_HEX:secret}})
const verify=(secret=key)=>promisify(execFile)(process.execPath,
  ['server/backup-archive.mjs','verify',join(dir,'sealed')],{env:{...process.env,BACKUP_KEY_HEX:secret}})
try {
  const bytes=randomBytes(250000)
  await writeFile(join(dir,'source'),bytes)
  await run('encrypt','source','sealed')
  await verify()
  await assert.rejects(verify(randomBytes(32).toString('hex')))
  assert.deepEqual((await readdir(dir)).sort(),['sealed','source'])
  await run('decrypt','sealed','copy')
  assert.deepEqual(await readFile(join(dir,'copy')),bytes)
  await assert.rejects(run('decrypt','sealed','copy'),/EEXIST/)
  await assert.rejects(run('decrypt','sealed','wrong',randomBytes(32).toString('hex')))
  const attempts=await Promise.allSettled([run('encrypt','source','race'),run('encrypt','source','race')])
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1)
  assert.match(attempts.find(result=>result.status==='rejected').reason.message,/EEXIST/)
  await run('decrypt','race','winner')
  assert.deepEqual(await readFile(join(dir,'winner')),bytes)
  // Change the isolated source after flushing the output, before publishing the archive.
  const hook=join(dir,'change-source.mjs')
  await writeFile(hook,`
    import fs from 'node:fs/promises'
    import {syncBuiltinESMExports} from 'node:module'
    const open=fs.open
    fs.open=async(...args)=>{
      const handle=await open(...args)
      if(args[1]==='wx'){
        const sync=handle.sync.bind(handle)
        handle.sync=async()=>{await sync();await fs.truncate(process.argv[3],7)}
      }
      return handle
    }
    syncBuiltinESMExports()
  `)
  await assert.rejects(promisify(execFile)(process.execPath,['--import',pathToFileURL(hook).href,
    'server/backup-archive.mjs','encrypt',join(dir,'source'),join(dir,'incomplete')],{env:{...process.env,BACKUP_KEY_HEX:key}}),
    /Исходный файл изменился/)
  const corrupt=await readFile(join(dir,'sealed'))
  corrupt[100]^=1
  await writeFile(join(dir,'sealed'),corrupt)
  await assert.rejects(verify())
  await assert.rejects(run('decrypt','sealed','damaged'))
  assert.deepEqual((await readdir(dir)).sort(),['change-source.mjs','copy','race','sealed','source','winner'])
  console.log('PASS: encrypted archive round trip, wrong key, damaged archive, existing output')
} finally { await rm(dir,{recursive:true,force:true}) }
