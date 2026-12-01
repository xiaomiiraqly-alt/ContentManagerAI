import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { open, link, unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const [mode,source,destination]=process.argv.slice(2)
const verifyOnly=mode==='verify'
if (!['encrypt','decrypt','verify'].includes(mode) || !source || (verifyOnly ? destination!==undefined : !destination))
  throw new Error('Использование: node server/backup-archive.mjs encrypt|decrypt вход выход или verify архив')
if (!/^[0-9a-f]{64}$/i.test(process.env.BACKUP_KEY_HEX ?? ''))
  throw new Error('Требуется отдельный 256-битный ключ BACKUP_KEY_HEX')
const key=Buffer.from(process.env.BACKUP_KEY_HEX,'hex')
const magic=Buffer.from('CMPB0001')
const headerSize=magic.length+12
const tagSize=16
const temporary=verifyOnly ? null : destination+'.'+randomUUID()+'.part'
const input=await open(source,'r')
let output
try {
  if(!verifyOnly)output=await open(temporary,'wx',0o600)
  const original=await input.stat({bigint:true})
  const size=Number(original.size)
  if(!original.isFile() || !Number.isSafeInteger(size))throw new Error('Для архива требуется обычный файл поддерживаемого размера')
  let header, cipher
  if (mode==='encrypt') {
    const nonce=randomBytes(12)
    header=Buffer.concat([magic,nonce])
    cipher=createCipheriv('aes-256-gcm',key,nonce)
    await output.writeFile(header)
  } else {
    header=Buffer.alloc(headerSize)
    const tag=Buffer.alloc(tagSize)
    if(size<headerSize+tagSize || (await input.read(header,0,headerSize,0)).bytesRead!==headerSize ||
      !header.subarray(0,magic.length).equals(magic)) throw new Error('Неверный формат архива')
    if((await input.read(tag,0,tagSize,size-tagSize)).bytesRead!==tagSize)throw new Error('Архив обрезан')
    cipher=createDecipheriv('aes-256-gcm',key,header.subarray(magic.length))
    cipher.setAuthTag(tag)
  }
  cipher.setAAD(header)
  const start=mode==='encrypt'?0:headerSize
  const end=mode==='encrypt'?size:size-tagSize
  const stream=start===end?[]:input.createReadStream({start,end:end-1,autoClose:false})
  await pipeline(stream,cipher,async function(chunks) {
    for await (const chunk of chunks) {
      if(verifyOnly)chunk.fill(0)
      else await output.writeFile(chunk)
    }
  })
  if(mode==='encrypt') await output.writeFile(cipher.getAuthTag())
  if(output)await output.sync()
  const final=await input.stat({bigint:true})
  if(final.size!==original.size || final.mtimeNs!==original.mtimeNs || final.ctimeNs!==original.ctimeNs)
    throw new Error('Исходный файл изменился во время обработки архива')
  if(verifyOnly){
    console.log('Целостность зашифрованного архива подтверждена.')
  }else{
    const expectedSize=mode==='encrypt'?size+headerSize+tagSize:size-headerSize-tagSize
    if((await output.stat()).size!==expectedSize)throw new Error('Неполная запись архива')
    await output.close()
    await link(temporary,destination)
  }
} finally {
  key.fill(0)
  await input.close()
  if(output) {
    await output.close()
    await unlink(temporary)
  }
}
