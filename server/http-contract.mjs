import {z} from 'zod'

const statusCodes={400:'invalid_request',401:'unauthenticated',403:'forbidden',404:'not_found',409:'conflict',410:'expired',
  412:'precondition_failed',413:'too_large',415:'unsupported_type',422:'validation_failed',429:'rate_limited',500:'internal_error',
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

export function registerHttpContract(app,fail){
  const paths={}
  app.addHook('onRoute',route=>{
    if(!route.url.startsWith('/api/'))return
    const path=route.url.replace(/:([a-zA-Z0-9_]+)/g,'{$1}')
    const item=paths[path]??={}
    for(const method of [route.method].flat()){
      if(method==='HEAD'||method==='OPTIONS')continue
      const parameters=[...path.matchAll(/{(\w+)}/g)].map(([,name])=>({name,in:'path',required:true,schema:{type:'string'}}))
      const op={parameters,security:[{session:[]}],responses:{
        '2XX':{description:'Операция выполнена или принята в очередь'},
        default:{description:'Ошибка запроса',content:{'application/json':{schema:{$ref:'#/components/schemas/ApiError'}}}}
      }}
      if(!['GET','HEAD'].includes(method))parameters.push({name:'x-editor-request',in:'header',required:true,schema:{const:'1'}})
      if(method==='PATCH')parameters.push({name:'If-Match',in:'header',schema:{type:'string',example:'"2"'}})
      if(['/api/setup','/api/session','/api/health','/api/openapi.json','/api/account/redeem'].includes(path))op.security=[]
      const body=route.schema?.body??requestSchema(method,path)
      if(body)op.requestBody={required:true,content:{'application/json':{schema:body}}}
      if(route.schema?.querystring?.properties)for(const [name,schema] of Object.entries(route.schema.querystring.properties))
        parameters.push({name,in:'query',required:route.schema.querystring.required?.includes(name)??false,schema})
      if(path==='/api/asset-uploads/{id}/chunks' && method==='PUT')
        op.requestBody={required:true,content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}}
      item[method.toLowerCase()]=op
    }
  })
  app.addHook('preValidation',async req=>{
    const tag=req.headers['if-match']
    if(tag===undefined || !['PATCH','PUT'].includes(req.method))return
    if(!req.body || typeof req.body!=='object' || Array.isArray(req.body) || Buffer.isBuffer(req.body))
      fail(400,'Для проверки версии нужен объект JSON.')
    const match=/^"(0|[1-9]\d*)"$/.exec(tag)
    const revision=match?Number(match[1]):NaN
    if(!Number.isSafeInteger(revision))fail(400,'Укажите номер версии в двойных кавычках в заголовке If-Match.')
    if(req.body.revision!==undefined && req.body.revision!==revision)fail(412,'Версия заголовка отличается от версии формы.')
    // Apply this contract only to resources with a persisted revision.
    if(!(/\/calendar-date$|\/posts\/:id$|\/channels\/:id$|\/rubrics\/:id$|\/organizations\/:id$|\/template$|\/ai-budget$|\/cover-template$/.test(req.routeOptions.url)))
      fail(400,'Этот маршрут не поддерживает If-Match.')
    req.body.revision=revision
  })
  app.setErrorHandler((error,req,res)=>{
    const status=error instanceof z.ZodError?422:Number(error.statusCode)||500
    const fieldErrors=Object.create(null)
    if(error instanceof z.ZodError)for(const issue of error.issues){
      const key=issue.path.join('.')||'_'
      ;(fieldErrors[key]??=[]).push(issue.message)
    }
    const message=status>=500 && status!==507?'Ошибка сервера':error instanceof z.ZodError?'Проверьте введённые данные':error.message
    res.code(status===409 && req.headers['if-match']?412:status).send({error:message,fieldErrors})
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
  app.get('/api/openapi.json',async()=>({openapi:'3.1.0',info:{title:'ContentManagerAI',version:'1'},paths,
    components:{securitySchemes:{session:{type:'apiKey',in:'cookie',name:'session'}},schemas:{ApiError:errorSchema}}}))
}
