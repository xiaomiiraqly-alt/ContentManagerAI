import {createHash} from 'node:crypto'
import {open} from 'node:fs/promises'

async function hashHandle(handle){
  const hash=createHash('sha256')
  const buffer=Buffer.allocUnsafe(256*1024)
  let position=0
  for(;;){
    const {bytesRead}=await handle.read(buffer,0,buffer.length,position)
    if(!bytesRead)break
    hash.update(buffer.subarray(0,bytesRead))
    position+=bytesRead
  }
  return hash.digest('hex')
}

export async function fileDigest(path){
  const handle=await open(path,'r')
  try {return await hashHandle(handle)}
  finally {await handle.close()}
}

export async function verifiedStream(path,expected){
  const handle=await open(path,'r')
  try {
    if(await hashHandle(handle)!==expected)
      throw Object.assign(new Error('Контрольная сумма оригинала не совпадает'),{statusCode:409})
    return handle.createReadStream({start:0})
  } catch(error){
    await handle.close()
    throw error
  }
}
