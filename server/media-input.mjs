import {copyFile, mkdtemp, writeFile, unlink, rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export async function withMediaInput(source, processFile) {
  const directory = await mkdtemp(join(tmpdir(), 'content-media-'))
  const input = join(directory, 'input')
  try {
    if(typeof source==='string') await copyFile(source,input)
    else await writeFile(input, source, {mode: 0o600, flag: 'wx'})
    return await processFile(input)
  } finally {
    try {
      await unlink(input)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    } finally {
      await rmdir(directory)
    }
  }
}
