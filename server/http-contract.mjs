import {operationFormats} from './http-formats.mjs'
import {describeRoute,registerDatabaseShapes} from './contract-source.mjs'
import {bindCondition,rewriteApiVersion} from './http-preconditions.mjs'
export {rewriteApiVersion}
import {z} from 'zod'

const statusCodes={400:'invalid_request',401:'unauthenticated',403:'forbidden',404:'not_found',409:'conflict',410:'expired',
  412:'precondition_failed',428:'precondition_required',413:'too_large',415:'unsupported_type',422:'validation_failed',429:'rate_limited',500:'internal_error',
  502:'upstream_error',503:'unavailable',507:'insufficient_storage'}
const errorSchema={type:'object',required:['code','error','message','fieldErrors','requestId'],properties:{
  code:{type:'string'},error:{type:'string'},message:{type:'string'},requestId:{type:'string'},
  fieldErrors:{type:'object',additionalProperties:{type:'array',items:{type:'string'}}}
}}
const credentials=z.object({login:z.string().min(1).max(120),password:z.string().min(12).max(256)})
const format=schema=>z.toJSONSchema(schema,{target:'draft-2020-12',unrepresentable:'any',io:'input'})
function requestSchema(method,path){
  if(method==='POST' && path==='/api/session')return format(credentials)
  if(method==='POST' && path==='/api/setup')return format(credentials.extend({key:z.string()}))
  if(method==='PUT' && path==='/api/posts/{id}/calendar-date')return format(z.object({revision:z.int().positive(),date:z.union([z.iso.date(),z.literal('')]),returnToDraft:z.boolean().optional()}))
  if(method==='PUT' && path==='/api/posts/{id}')return format(z.looseObject({organization:z.string(),title:z.string().min(1).max(180),body:z.string(),date:z.union([z.iso.date(),z.literal('')]),status:z.enum(['draft','review','ready','published']),platforms:z.array(z.string()).min(1),revision:z.int().positive().optional()}))
  if(method==='POST' && path==='/api/account/redeem')return format(z.object({token:z.string().length(43),password:z.string().min(12).max(256)}))
}

export function registerHttpContract(app,fail,columns=[]){
  registerDatabaseShapes(columns)
  const paths={},strictPaths={},versionFields=new Map()
  app.addHook('onRoute',route=>{
    if(!route.url.startsWith('/api/'))return
    const path=route.url.replace(/:([a-zA-Z0-9_]+)/g,'{$1}')
    const item=paths[path]??={},strict=strictPaths[path.replace(/^\/api/,'/api/v1')]??={}
    for(const method of [route.method].flat()){
      if(method==='HEAD'||method==='OPTIONS')continue
      const metadata=describeRoute(route),formats=operationFormats(method,path)
      const native=route.schema||{},body=native.body??formats.body??metadata.body??requestSchema(method,path)
      const q=native.querystring??metadata.query,params=native.params??metadata.params
      const parameters=[...path.matchAll(/{(\w+)}/g)].map(([,name])=>({name,in:'path',required:true,schema:params?.properties?.[name]??{type:'string'}}))
      for(const [name,schema] of Object.entries(q?.properties||{}))parameters.push({name,in:'query',required:q.required?.includes(name)||false,schema})
      for(const name of metadata.headers||[])parameters.push({name,in:'header',required:false,schema:{type:'string'}})
      const op={operationId:method.toLowerCase()+path.replace(/[^A-Za-z0-9]+(.)?/g,(_match,c)=>c?.toUpperCase()||''),parameters,security:[{session:[]}],responses:{default:{description:'Ошибка запроса',content:{'application/json':{schema:{$ref:'#/components/schemas/ApiError'}}}}}}
      const codes=new Set(metadata.successCodes?.length?metadata.successCodes:['200'])
      if(codes.has('202'))codes.add('200')
      for(const code of Object.keys(native.response||{}))if(/^2/.test(code))codes.add(code)
      for(const code of codes){
        const mimes=formats.mimes??(metadata.mimes?.length?metadata.mimes:['application/json'])
        op.responses[code]={description:code==='202'?'Поставлено в очередь':'Операция выполнена'}
        if(code!=='204')op.responses[code].content=Object.fromEntries(mimes.map(m=>[m,{schema:native.response?.[code]??(m==='application/json'?formats.response??metadata.response??{}:{type:'string',format:'binary'})}]))
      }
      if(!['GET','HEAD'].includes(method) && !route.config?.telegramObservation && !route.config?.intakeBot)parameters.push({name:'x-editor-request',in:'header',required:true,schema:{const:'1'}})
      if(['/api/setup','/api/session','/api/health','/api/openapi.json','/api/account/redeem'].includes(path)||route.config?.telegramObservation||route.config?.intakeBot)op.security=[]
      if(route.config?.telegramObservation)op.security=[{telegramWebhook:[]}]
      if(route.config?.intakeBot)op.security=[{telegramWebhook:[]},{maxWebhook:[]}]
      if(body && !['GET','HEAD'].includes(method))op.requestBody={required:true,content:{'application/json':{schema:body}}}
      if(path==='/api/asset-uploads/{id}/chunks' && method==='PUT')
        op.requestBody={required:true,content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}}
      const field=!['GET','HEAD'].includes(method) && ['revision','expectedRevision','baseRevision'].find(k=>body?.properties && Object.hasOwn(body.properties,k))
      if(field){
        versionFields.set(method+' '+route.url,field)
        parameters.push({name:'If-Match',in:'header',required:false,schema:{type:'string'},example:'"2"'})
      }
      item[method.toLowerCase()]=op
      const v1=structuredClone(op)
      v1.operationId='v1'+v1.operationId
      if(field){
        v1.parameters.find(p=>p.name==='If-Match').required=true
        v1.responses['428']={...v1.responses.default,description:'Отсутствует обязательный If-Match'}
        v1.responses['412']={...v1.responses.default,description:'Не выполнено условие изменения ресурса'}
        const schema=v1.requestBody?.content?.['application/json']?.schema
        if(schema?.required)schema.required=schema.required.filter(k=>k!==field)
      }
      strict[method.toLowerCase()]=v1
    }
  })
  async function currentRevision(req){
    const path=req.url.split('?')[0].replace(/\/posts\/([^/]+)\/(?:calendar-date|workflow|revision-task)$/,'/posts/$1')
    const candidates=[path,path.replace(/\/[^/]+$/,''),path.replace(/\/[^/]+\/[^/]+$/,'')]
    const ids=new Set(Object.values(req.params||{}).map(String))
    function extract(row){
      if(!row||typeof row!=='object')return null
      if(!Array.isArray(row) && Number.isSafeInteger(row.revision) && (row.id===undefined||ids.has(String(row.id))))return row.revision
      if(Array.isArray(row)){
        const matched=row.find(x=>x && ids.has(String(x.id)) && Number.isSafeInteger(x.revision))
        return matched?.revision??null
      }
      for(const field of ['rule','settings','definitions','runs','rows','items','sources']){
        const match=extract(row[field]);if(match!==null)return match
      }
      return null
    }
    for(const url of candidates){
      const read=await app.inject({method:'GET',url,headers:{cookie:req.headers.cookie||''}})
      if(read.statusCode===401||read.statusCode===403)fail(read.statusCode,'Недостаточно прав для чтения версии')
      if(read.statusCode!==200 || !String(read.headers['content-type']).includes('json'))continue
      const revision=extract(read.json());if(revision!==null)return revision
    }
    return null
  }
  app.addHook('preValidation',async req=>{
    if(['GET','HEAD','OPTIONS'].includes(req.method))return
    await bindCondition(req,versionFields.get(req.method+' '+req.routeOptions.url),currentRevision,fail)
  })
  app.setErrorHandler(async(error,req,res)=>{
    const status=error instanceof z.ZodError?422:Number(error.statusCode)||500
    const fieldErrors=Object.create(null)
    if(error instanceof z.ZodError)for(const issue of error.issues){
      const key=issue.path.join('.')||'_'
      ;(fieldErrors[key]??=[]).push(issue.message)
    }
    const message=status>=500 && status!==507?'Ошибка сервера':error instanceof z.ZodError?'Проверьте введённые данные':error.message
    let stale=status===409 && req.versionCondition && /(?:измен[её](?:н|ны|на|но)|изменил(?:ся|ась|ись)|версии? (?:устарела|не совпада)|устаревш|проверьте текущую версию)/i.test(message)
    if(status===409 && req.versionCondition && !stale){
      const current=await currentRevision(req).catch(()=>null)
      stale=current!==null && current!==req.body[req.versionCondition.field]
    }
    res.code(stale?412:status).send({error:message,fieldErrors})
  })
  app.addHook('preSerialization',async(req,res,payload)=>{
    if(!req.url.startsWith('/api/') || !payload || typeof payload!=='object')return payload
    if(res.statusCode>=400){
      const message=payload.error && typeof payload.error==='string'?payload.error:payload.message||'Запрос отклонён'
      return {...payload,error:message,message,code:statusCodes[res.statusCode]||'request_failed',fieldErrors:payload.fieldErrors??{},requestId:req.id}
    }
    if(Number.isSafeInteger(payload.revision) && payload.revision>=0)res.header('ETag','"'+payload.revision+'"')
    return payload
  })
  app.get('/api/openapi.json',async()=>({openapi:'3.1.0',info:{title:'ContentManagerAI',version:'1'},paths:{...paths,...strictPaths},
    components:{securitySchemes:{session:{type:'apiKey',in:'cookie',name:'session'},telegramWebhook:{type:'apiKey',in:'header',name:'X-Telegram-Bot-Api-Secret-Token'},maxWebhook:{type:'apiKey',in:'header',name:'X-Max-Bot-Api-Secret'}},schemas:{ApiError:errorSchema}}}))
}
