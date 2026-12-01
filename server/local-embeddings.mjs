import {requestGatewayJson} from './free-ai-transport.mjs'

const width=384
function modelEndpoint(route){
  if(route?.local!==true||!['ollama','llama.cpp'].includes(route.kind)||route.apiKey||
    typeof route.model!=='string'||!route.model.trim()||route.model.length>200)throw Error()
  const url=new URL(route.baseUrl)
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error()
  const loopback=['127.0.0.1','[::1]'].includes(url.hostname)
  if((!loopback||route.localModelOrigin)&&route.localModelOrigin!==url.origin)throw Error()
  url.pathname=url.pathname.replace(/\/+$/,'')+'/embeddings'
  return {url,access:loopback?'loopback':'private'}
}

function orderedVectors(rows,count){
  if(!Array.isArray(rows)||rows.length!==count)return null
  const vectors=new Array(count)
  for(const row of rows){
    if(!row||!Number.isInteger(row.index)||row.index<0||row.index>=count||vectors[row.index])return null
    const values=row.embedding
    if(!Array.isArray(values)||values.length!==width||!values.every(Number.isFinite))return null
    // Scale first so large finite values and subnormal numbers can both be normalized.
    const max=Math.max(...values.map(Math.abs))
    if(max===0)return null
    const scaled=values.map(value=>value/max)
    const length=Math.hypot(...scaled)
    vectors[row.index]=scaled.map(value=>value/length)
  }
  return vectors
}

export async function requestLocalEmbeddings(texts,route,options={}){
  const {purpose,...deps}=options??{}
  if(!['query','passage'].includes(purpose)||!Array.isArray(texts)||!texts.length||texts.length>32)
    return {status:422,error:'Укажите назначение и от 1 до 32 текстов.'}
  let total=0
  const input=[]
  for(const text of texts){
    if(typeof text!=='string'||text.length>4000||!text.trim()||(total+=text.length)>32000)
      return {status:422,error:'Проверьте размер и содержимое текстов.'}
    input.push(purpose+': '+text.trim())
  }
  let target
  try{target=modelEndpoint(route)}
  catch{return {status:503,error:'Локальный маршрут векторной модели недоступен.'}}
  const reply=await requestGatewayJson(target.url,{access:target.access,headers:{'content-type':'application/json'},
    body:JSON.stringify({model:route.model,input,encoding_format:'float'})},deps)
  if(reply.status!==200)return reply
  const vectors=orderedVectors(reply.json?.data,input.length)
  return vectors?{status:200,vectors}:{status:502,error:'Модель вернула некорректные векторы. Ожидается по 384 числа на текст.'}
}
