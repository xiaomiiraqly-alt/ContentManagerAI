import {lookup as dnsLookup} from 'node:dns/promises'
import {get as httpsGet} from 'node:https'
import {isIP} from 'node:net'
import ipaddr from 'ipaddr.js'

const feedMaxBytes=1024*1024
const publicV6=ipaddr.parse('2000::')

function failure(message){
  return Object.assign(new Error(message),{statusCode:422})
}

function isPublic({address,family}){
  if(![4,6].includes(family)||isIP(address)!==family)return false
  const ip=ipaddr.parse(address)
  return ip.range()==='unicast' && (family===4||ip.match(publicV6,3))
}

async function resolvePublic(hostname,lookup,ms){
  if(isIP(hostname))return [{address:hostname,family:isIP(hostname)}]
  let timer
  try{
    return await Promise.race([
      lookup(hostname,{all:true,verbatim:true}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('Истекло время разрешения адреса ленты')),ms)})
    ])
  }finally{clearTimeout(timer)}
}

export async function readPublicFeed(value,options){
  const {raw}=await readPublicHttps(value,options)
  try{return new TextDecoder('utf-8',{fatal:true}).decode(raw)}
  catch{throw failure('Не удалось прочитать XML ленты в UTF-8')}
}

export async function readPublicHttps(value,{lookup=dnsLookup,get=httpsGet,dnsMs=3000,requestMs=10000,maxBytes=feedMaxBytes,accept='application/rss+xml, application/atom+xml, application/xml, text/xml'}={}){
  let url
  try{url=new URL(value)}catch{throw failure('Некорректный адрес ленты')}
  if(url.protocol!=='https:'||url.username||url.password||url.href.length>2048)throw failure('Требуется публичный адрес HTTPS без данных авторизации')
  const hostname=url.hostname.replace(/^\[|\]$/g,'')
  let addresses
  try{addresses=await resolvePublic(hostname,lookup,dnsMs)}
  catch{throw failure('Не удалось определить адрес ленты за отведённое время')}
  if(!addresses.length||!addresses.every(isPublic))throw failure('Адрес ленты не является публичным')
  const pinned=addresses[0]
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),requestMs)
  try{
    return await new Promise((resolve,reject)=>{
      const req=get(url,{
        agent:false,signal:controller.signal,family:pinned.family,autoSelectFamily:false,
        lookup:(_host,options,done)=>options.all?done(null,[pinned]):done(null,pinned.address,pinned.family),
        headers:{accept,'accept-encoding':'identity'}
      },async res=>{
        try{
          if(res.statusCode!==200)throw failure('Источник вернул HTTP '+res.statusCode)
          if(res.headers['content-encoding'] && res.headers['content-encoding']!=='identity')throw failure('Источник вернул сжатое содержимое')
          if(Number(res.headers['content-length'])>maxBytes)throw failure('Ответ источника превышает допустимый размер')
          let bytes=0
          const chunks=[]
          for await(const chunk of res){
            bytes+=chunk.length
            if(bytes>maxBytes)throw failure('Ответ источника превышает допустимый размер')
            chunks.push(chunk)
          }
          if(!res.complete)throw failure('Источник передал неполный ответ')
          resolve({raw:Buffer.concat(chunks,bytes),contentType:String(res.headers['content-type']??'')})
        }catch(error){
          res.destroy()
          reject(error.statusCode?error:failure('Не удалось прочитать содержимое источника'))
        }
      })
      req.on('error',()=>reject(failure(controller.signal.aborted?'Истекло время чтения ленты':'Не удалось установить защищённое соединение с источником')))
    })
  }finally{clearTimeout(timer)}
}
