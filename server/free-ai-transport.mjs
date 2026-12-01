import {editorialTasks} from '../src/editorial-tasks.js'
import {lookup as dnsLookup} from 'node:dns/promises'
import {request as httpsRequest} from 'node:https'
import {request as httpRequest} from 'node:http'
import {isIP} from 'node:net'
import ipaddr from 'ipaddr.js'
import {editorialRequestBody,localModelTimeout,parseEditorialCompletion} from '../ai-server.js'

const hosts=new Map([
  ['groq',['api.groq.com']],['zai',['api.z.ai','open.bigmodel.cn']],
  ['openrouter',['openrouter.ai']],['gemini',['generativelanguage.googleapis.com']],['cloudflare',['api.cloudflare.com']]
])
const globalV6=ipaddr.parse('2000::')
const limit=1024*1024

function route(config){
  const url=new URL(config.baseUrl)
  if(url.username||url.password||url.search||url.hash||!config.model?.trim())throw new Error()
  const local=['ollama','llama.cpp'].includes(config.kind)
  let access='public'
  if(local){
    if(!['http:','https:'].includes(url.protocol))throw new Error()
    access=['127.0.0.1','[::1]'].includes(url.hostname)?'loopback':'private'
    if(access==='private' && config.localModelOrigin!==url.origin)throw new Error()
  }else{
    if(url.protocol!=='https:'||config.freeConfirmed!==true||config.allowExternal!==true)throw new Error()
    if(config.apiKey||config.kind==='openai-compatible'){
      const pin=new URL(config.allowedOrigin)
      if(pin.href!==pin.origin+'/'||pin.origin!==url.origin||isIP(pin.hostname.replace(/^\[|\]$/g,''))||!pin.hostname.includes('.'))throw new Error()
    }
    if(config.kind!=='openai-compatible' && (!hosts.get(config.kind)?.includes(url.hostname)||url.port))throw new Error()
    if(config.kind==='openrouter'&&config.model!=='openrouter/free'&&!config.model.endsWith(':free'))throw new Error()
  }
  url.pathname=url.pathname.replace(/\/$/,'')+'/chat/completions'
  return {url,local,access}
}

async function pinnedAddress(hostname,lookup,ms,access){
  let timer
  try{
    const literal=hostname.replace(/^\[|\]$/g,'')
    const rows=isIP(literal)?[{address:literal,family:isIP(literal)}]:await Promise.race([
      lookup(hostname,{all:true,verbatim:true}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error()),ms)})
    ])
    if(!rows.length||!rows.every(({family,address})=>{
      if(![4,6].includes(family)||isIP(address)!==family)return false
      const ip=ipaddr.parse(address)
      if(access==='loopback')return ip.range()==='loopback'
      if(access==='private')return ['private','uniqueLocal','loopback'].includes(ip.range())
      return ip.range()==='unicast' && (family===4||ip.match(globalV6,3))
    }))throw new Error()
    return rows[0]
  }finally{clearTimeout(timer)}
}

function quotaHeaders(headers){
  const found={}
  for(const name of ['x-ratelimit-limit-requests','x-ratelimit-limit-tokens','x-ratelimit-remaining-requests','x-ratelimit-remaining-tokens',
    'x-ratelimit-reset-requests','x-ratelimit-reset-tokens','ratelimit-limit','ratelimit-remaining','ratelimit-reset']){
    const value=headers?.[name]
    if(typeof value==='string' && /^[0-9.smhd, -]{1,60}$/.test(value))found[name]=value
  }
  return Object.keys(found).length?{limits:found}:{}
}
async function postJson(url,request,options,body){
  return new Promise((resolve,reject)=>{
    const req=request(url,options,async res=>{
      if(res.statusCode!==200){
        const retryAfter=res.headers?.['retry-after']
        let retryAfterSeconds
        if(typeof retryAfter==='string'){
          const seconds=/^\d+$/.test(retryAfter)?Number(retryAfter):Math.ceil((Date.parse(retryAfter)-Date.now())/1000)
          if(Number.isSafeInteger(seconds) && seconds>0)retryAfterSeconds=seconds
        }
        resolve({httpStatus:res.statusCode,retryAfterSeconds,...quotaHeaders(res.headers)})
        res.destroy()
        return
      }
      try{
        if(Number(res.headers['content-length'])>limit)throw new Error()
        let bytes=0
        const chunks=[]
        for await(const chunk of res){
          bytes+=chunk.length
          if(bytes>limit)throw new Error()
          chunks.push(chunk)
        }
        if(!res.complete)throw new Error()
        resolve({httpStatus:200,...quotaHeaders(res.headers),completion:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes)))})
      }catch{res.destroy();resolve({httpStatus:200,completion:null})}
    })
    req.on('error',reject)
    req.end(body)
  })
}

export async function requestGatewayJson(url,{access='public',method='POST',headers={},body},{lookup=dnsLookup,request,dnsMs=3000,requestMs=60000,signal}={}){
  let pinned
  try{pinned=await pinnedAddress(url.hostname,lookup,dnsMs,access)}
  catch{return {status:503,error:'Не удалось подтвердить разрешённый адрес поставщика.'}}
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),requestMs)
  try{
    const options={method,agent:false,signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal,headers:{'accept-encoding':'identity',...headers},
      family:pinned.family,autoSelectFamily:false,
      lookup:(_host,opts,done)=>opts.all?done(null,[pinned]):done(null,pinned.address,pinned.family)}
    const result=await postJson(url,request??(url.protocol==='https:'?httpsRequest:httpRequest),options,body)
    if(result.httpStatus===200)return {status:200,json:result.completion,...(result.limits?{limits:result.limits}:{})}
    if(result.httpStatus===429)return {status:429,...(result.limits?{limits:result.limits}:{}),retryable:true,retryAfterSeconds:result.retryAfterSeconds,error:'Поставщик ограничил число запросов.'}
    return {status:502,retryable:[408,500,502,503,504].includes(result.httpStatus),error:'Поставщик не вернул ответ.'}
  }catch{return {status:503,retryable:true,error:'Не удалось связаться с поставщиком.'}}
  finally{clearTimeout(timer)}
}

// llama.cpp compiles this schema to a grammar, including the actual platform keys.
function editorialFormat({action,channels,evidence,resultSections,resultSchema}) {
  const string={type:'string',minLength:1}
  const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
  const channelsObject=()=>object(Object.fromEntries(channels.map(channel=>[channel,string])))
  const hashtags={type:'array',items:string,minItems:1,maxItems:8}
  let schema
  if(editorialTasks[action])schema=object({sections:object(Object.fromEntries((resultSections?.length?resultSections:editorialTasks[action][2]).map(key=>[key,string])))})
  if(editorialTasks[action] && resultSchema)schema=resultSchema
  if(action==='generate'){
    const citations={type:'array',minItems:1,maxItems:30,items:object({quote:string,source:{type:['integer','null'],minimum:1,maximum:evidence?.length??8}})}
    schema=object({body:string,versions:channelsObject(),hashtags,...(evidence?.length?{citations}:{})})
  }
  if(action==='adapt')schema=object({versions:channelsObject()})
  if(action==='revise')schema=object({body:string})
  if(action==='hashtags')schema=object({hashtags})
  return schema && {type:'json_schema',json_schema:{name:'editorial_'+action,strict:true,schema}}
}

export async function inspectFreeModels(config,deps){
  let target
  try{target=route(config)}catch{return {status:422,error:'Маршрут не поддерживает проверку списка моделей или запрещён политикой.'}}
  const {url,access,local}=target,headers={}
  url.pathname=url.pathname.replace(/chat\/completions$/,'models')
  if(!local && config.apiKey)headers.authorization='Bearer '+config.apiKey
  const response=await requestGatewayJson(url,{access,method:'GET',headers},deps)
  if(response.status!==200)return response
  if(!Array.isArray(response.json?.data))return {status:502,error:'Поставщик не вернул каталог моделей.'}
  const models=response.json.data.map(row=>row?.id).filter(id=>typeof id==='string' && id.length<=300).slice(0,10000)
  let account=null
  if(config.kind==='openrouter' && headers.authorization){
    const keyUrl=new URL(url);keyUrl.pathname='/api/v1/key'
    const key=await requestGatewayJson(keyUrl,{access,method:'GET',headers},deps)
    const v=key.json?.data
    if(key.status===200 && v)account={freeTier:typeof v.is_free_tier==='boolean'?v.is_free_tier:null,
      remainingUsd:Number.isFinite(v.limit_remaining)?v.limit_remaining:null,spentUsd:Number.isFinite(v.usage)?v.usage:null}
  }
  const modelPrices=response.json.data.filter(r=>r?.pricing && typeof r.id==='string' && [r.pricing.prompt,r.pricing.completion].every(x=>x!=null && x!=='' && Number.isFinite(Number(x))))
    .map(r=>({model:r.id,inputUsdPerToken:Number(r.pricing.prompt),outputUsdPerToken:Number(r.pricing.completion)}))
  return {status:200,data:{models,account,modelPrices,...(response.limits?{limits:response.limits}:{}),checkedAt:new Date().toISOString()}}
}
export async function requestFreeEditorial(input,config,deps){
  let target
  try{target=route(config)}catch{return {status:503,error:'Маршрут модели запрещён или настроен не полностью.'}}
  const {url,local}=target,headers={'content-type':'application/json'}
  if(!local && config.apiKey)headers.authorization='Bearer '+config.apiKey
  let body
  try{
    const payload=editorialRequestBody(input,config.model)
    const options=config.modelOptions||{}
    if(options.temperature!==undefined)payload.temperature=options.temperature
    if(options.outputTokens)payload.max_tokens=options.outputTokens
    // UTF-8 bytes conservatively bound input tokens without a model-specific tokenizer.
    if(options.contextTokens && Buffer.byteLength(JSON.stringify(payload.messages))+(payload.max_tokens||0)>options.contextTokens)
      return {status:422,error:'Запрос превышает настроенный контекст модели.'}
    if(config.kind==='llama.cpp' && !payload.response_format)payload.response_format=editorialFormat(input)
    body=JSON.stringify(payload)
  }
  catch{return {status:422,error:'Проверьте параметры операции.'}}
  const result=await requestGatewayJson(url,{access:target.access,headers,body},local?{requestMs:localModelTimeout(),...deps}:deps)
  if(result.status!==200)return result
  const cost=result.json?.usage?.cost
  const reportedUsd=config.kind==='openrouter'&&Number.isFinite(cost)&&cost>=0?cost:null
  return {...parseEditorialCompletion(input,result.json),...(result.limits?{limits:result.limits}:{}),...(reportedUsd!=null?{reportedUsd}:{})}
}
