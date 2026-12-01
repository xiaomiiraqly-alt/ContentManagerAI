import { argon2, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const legacyDerive=promisify(scrypt)
const derive=promisify(argon2)
const prefix='$argon2id$v=19$m=65536,t=3,p=1$'
const encode=(bytes:Buffer)=>bytes.toString('base64').replace(/=+$/,'')
const argon=(message:string,nonce:Buffer)=>derive('argon2id',{message,nonce,memory:65536,passes:3,parallelism:1,tagLength:32})

export async function hashPassword(password:string) {
  const salt=randomBytes(16)
  return prefix+encode(salt)+'$'+encode(await argon(password,salt))
}

export async function verifyPassword(password:string,stored:string) {
  if(stored.startsWith(prefix)) {
    const parts=stored.slice(prefix.length).split('$')
    if(parts.length!==2) return false
    const [salt,expected]=parts.map(value=>Buffer.from(value,'base64'))
    return salt.length===16 && expected.length===32 && timingSafeEqual(await argon(password,salt),expected)
  }
  if(!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false
  const [salt,expected]=stored.split(':')
  return timingSafeEqual(await legacyDerive(password,salt,64),Buffer.from(expected,'hex'))
}
