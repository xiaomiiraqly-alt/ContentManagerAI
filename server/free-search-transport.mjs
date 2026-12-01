import {isIP} from 'node:net'
import ipaddr from 'ipaddr.js'
import {requestGatewayJson} from './free-ai-transport.mjs'

const origins={tavily:'https://api.tavily.com',exa:'https://api.exa.ai'}

function endpoint(route,env){
  const url=new URL(route.baseUrl)
  if(url.username||url.password||url.search||url.hash||route.allowExternal!==true)throw new Error()
  let access='public'
  if(route.kind==='searxng'){
    if(route.local!==true||route.apiKey||!['http:','https:'].includes(url.protocol))throw new Error()
    if(url.hostname==='localhost'||url.hostname==='[::1]'||/^127\./.test(url.hostname)&&isIP(url.hostname)){
      access='loopback'
    }else{
      const allowed=String(env.AI_GATEWAY_LOCAL_ORIGINS??'').split(/[\s,]+/).map(origin=>origin.replace(/\/$/,''))
      if(!allowed.includes(url.origin))throw new Error()
      access='private'
    }
  }else{
    if(!Object.hasOwn(origins,route.kind)||route.local||route.freeConfirmed!==true||url.origin!==origins[route.kind]||
      route.allowedOrigin?.replace(/\/$/,'')!==url.origin||!route.apiKey)throw new Error()
  }
  url.pathname=url.pathname.replace(/\/$/,'')
  if(!url.pathname.endsWith('/search'))url.pathname=url.pathname.replace(/\/$/,'')+'/search'
  return {url,access}
}

function sourceUrl(value){
  if(typeof value!=='string'||value.length>2048)return null
  try{
    const url=new URL(value)
    if(url.username||url.password||!['http:','https:'].includes(url.protocol))return null
    const host=url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'')
    if(isIP(host)){
      const ip=ipaddr.parse(host)
      if(ip.range()!=='unicast'||(ip.kind()==='ipv6'&&!ip.match(ipaddr.parse('2000::'),3)))return null
    }else if(!host.includes('.')||/(?:^|\.)(?:localhost|local|internal|onion|lan|home\.arpa)$/.test(host))return null
    if([...url.searchParams.keys()].some(key=>/token|secret|credential|password|signature|api.?key|^key$|^sig$|^auth$/i.test(key)))return null
    url.hash=''
    return url.href
  }catch{return null}
}

function normalize(rows){
  const results=[],seen=new Set()
  for(const item of rows){
    if(!item||typeof item!=='object')continue
    const url=sourceUrl(item.url)
    if(!url||seen.has(url)||typeof item.title!=='string'||!item.title.trim())continue
    seen.add(url)
    const rawDate=item.publishedDate??item.published_date??item.pubdate
    const timestamp=typeof rawDate==='string'?Date.parse(rawDate):NaN
    const text=Array.isArray(item.highlights)?item.highlights.filter(s=>typeof s==='string').join(' '):(item.content??item.text??'')
    results.push({title:item.title.trim().slice(0,300),url,excerpt:typeof text==='string'?text.trim().slice(0,4000):'',
      date:Number.isFinite(timestamp)?new Date(timestamp).toISOString().slice(0,10):null})
    if(results.length>=10)break
  }
  return results
}

function shortText(value,limit){
  return typeof value==='string'?value.trim().slice(0,limit):''
}

function imageResults(rows,kind){
  const results=[],seen=new Set()
  for(const entry of rows){
    if(!entry)continue
    const item=typeof entry==='string'?{url:entry}:entry
    const imageUrl=sourceUrl(kind==='tavily'?item.url:item.img_src)
    if(!imageUrl||seen.has(imageUrl))continue
    seen.add(imageUrl)
    const page=sourceUrl(kind==='tavily'?item.source_url:item.url)
    results.push({title:shortText(item.title||item.description,300),url:page&&page!==imageUrl?page:'',
      imageUrl,author:shortText(item.author||item.creator,300),terms:shortText(item.license||item.terms,1000)})
    if(results.length===10)break
  }
  return results
}

export function requestFreeSearch(query,route,deps={}){
  return search(query,route,deps,false)
}

export function requestFreeImageSearch(query,route,deps={}){
  return search(query,route,deps,true)
}

async function search(query,route,deps,images){
  if(images&&!['searxng','tavily'].includes(route?.kind))return {status:503,error:'Маршрут не поддерживает поиск изображений.'}
  if(typeof query!=='string'||!query.trim()||query.length>500)return {status:422,error:'Введите поисковый запрос длиной до 500 символов.'}
  query=query.trim()
  let target
  try{target=endpoint(route,deps.env??process.env)}catch{return {status:503,error:'Поисковый маршрут запрещён или настроен не полностью.'}}
  const {url,access}=target
  let method='POST',headers={'content-type':'application/json'},body
  if(route.kind==='searxng'){
    method='GET'
    headers={accept:'application/json'}
    url.searchParams.set('q',query)
    url.searchParams.set('format','json')
    if(images)url.searchParams.set('categories','images')
  }else if(route.kind==='tavily'){
    headers.authorization='Bearer '+route.apiKey
    body=JSON.stringify({query,max_results:10,search_depth:'basic',...(images?{include_images:true,include_image_descriptions:true}:{})})
  }else{
    headers['x-api-key']=route.apiKey
    body=JSON.stringify({query,numResults:10,contents:{highlights:true}})
  }
  const reply=await requestGatewayJson(url,{access,method,headers,body},deps)
  if(reply.status!==200)return reply
  const rows=images&&route.kind==='tavily'?reply.json?.images:reply.json?.results
  if(!Array.isArray(rows))return {status:502,error:'Поисковый сервис вернул неподходящий формат.'}
  return {status:200,data:{results:images?imageResults(rows,route.kind):normalize(rows)}}
}
