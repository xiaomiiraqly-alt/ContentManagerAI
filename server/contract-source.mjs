import {readFileSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {getCallSites} from 'node:util'
import {parseSync} from 'rolldown/utils'
import {z} from 'zod'

const modules=new Map(),origins=new WeakMap(),parents=new WeakMap(),unknown=Symbol('unknown')
const root=fileURLToPath(new URL('../',import.meta.url))
const serverDirectory=fileURLToPath(new URL('./',import.meta.url))
const format=value=>{
  if(!value?._zod)return {}
  try{const {$schema,...shape}=z.toJSONSchema(value,{io:'input',target:'draft-2020-12',unrepresentable:'any'});return shape}catch{return {}}
}
function visit(node,fn){
  if(!node || typeof node!=='object' || !node.type)return
  if(fn(node)===false)return
  for(const key of Object.keys(node)){
    const value=node[key]
    if(Array.isArray(value))for(const item of value)visit(item,fn)
    else if(value?.type)visit(value,fn)
  }
}
function source(file){
  if(modules.has(file))return modules.get(file)
  const text=readFileSync(file,'utf8'),ast=parseSync(file,text).program
  const md={file,text,ast,bindings:new Map(),routes:[],imports:new Map()}
  modules.set(file,md)
  visit(ast,node=>{
    origins.set(node,md)
    for(const v of Object.values(node))if(Array.isArray(v)){for(const item of v)if(item?.type)parents.set(item,node)}else if(v?.type)parents.set(v,node)
    const add=(name,value)=>{const a=md.bindings.get(name)||[];a.push({node,value});md.bindings.set(name,a)}
    if(node.type==='VariableDeclarator' && node.id.type==='Identifier')add(node.id.name,node.init)
    if(node.type==='FunctionDeclaration' && node.id)add(node.id.name,node)
    if(node.type==='ImportDeclaration' && node.source.value.startsWith('.')){
      for(const spec of node.specifiers)md.imports.set(spec.local.name,{name:spec.imported?.name||'default',file:fileURLToPath(new URL(node.source.value,pathToFileURL(file)))})
    }
    if(node.type==='CallExpression' && node.callee.object?.name==='app' && ['get','put','post','patch','delete'].includes(node.callee.property?.name)){
      md.routes.push({node,start:text.slice(0,node.start).split('\n').length,end:text.slice(0,node.end).split('\n').length})
    }
  })
  return md
}
function scope(node){
  for(let n=node;n;n=parents.get(n))if(['Program','BlockStatement','ArrowFunctionExpression','FunctionDeclaration','FunctionExpression'].includes(n.type))return n
}
function lookup(node){
  const md=origins.get(node)
  if(!md)return null
  let best
  for(const candidate of md.bindings.get(node.name)||[]){
    const parent=scope(parents.get(candidate.node))
    if(!parent || node.start<parent.start || node.end>parent.end)continue
    if(!best || parent.end-parent.start<best.span)best={span:parent.end-parent.start,value:candidate.value}
  }
  if(best)return best.value
  const external=md.imports.get(node.name)
  if(!external||!external.file.startsWith(root)||!external.file.match(/\.[mc]?[jt]s$/))return null
  return source(external.file).bindings.get(external.name)?.[0]?.value
}
const pureMethods=new Set('string number int boolean date coerce object strictObject looseObject array union literal enum uuid url httpUrl email iso datetime time record tuple discriminatedUnion unknown any never optional nullable nullish default min max nonnegative positive nonpositive int finite strict trim maxLength minLength startsWith endsWith length regex safe extend merge pick omit partial required passthrough catch readonly transform preprocess refine superRefine pipe lowerCase uppercase lowercase'.split(' '))
function valueOf(node,seen=new Set()){
  if(!node || seen.has(node)||seen.size>45)return unknown
  const next=new Set([...seen,node]),get=n=>valueOf(n,next)
  if(node.type==='Literal')return node.value
  if(['TSAsExpression','ChainExpression','ParenthesizedExpression'].includes(node.type))return get(node.expression)
  if(node.type==='Identifier'){
    if(node.name==='z')return z
    if(node.name==='undefined')return undefined
    return get(lookup(node))
  }
  if(node.type==='ArrayExpression'){
    const out=[]
    for(const v of node.elements){const value=get(v?.argument||v);if(value===unknown)return unknown;if(v.type==='SpreadElement')out.push(...value);else out.push(value)}
    return out
  }
  if(node.type==='ObjectExpression'){
    const out={}
    for(const p of node.properties){
      if(p.type==='SpreadElement'){const v=get(p.argument);if(v && v!==unknown)Object.assign(out,v);continue}
      const name=p.key.name??p.key.value
      if(name==='__proto__'||name==='constructor'||name==='prototype')continue
      const val=get(p.value);out[name]=val===unknown?z.unknown():val
    }
    return out
  }
  if(node.type==='MemberExpression'){
    const base=get(node.object),key=node.property?.name??node.property?.value
    if([z,z.iso,z.coerce].includes(base) && pureMethods.has(key))return base[key]
  }
  if(node.type==='CallExpression'){
    const callee=node.callee,key=callee.property?.name
    if(callee.object?.name==='Object' && key==='keys'){
      const obj=get(node.arguments[0]);return obj!==unknown && obj?Object.keys(obj):unknown
    }
    if(!pureMethods.has(key))return unknown
    const base=get(callee.object)
    if(base===unknown || ![z,z.iso,z.coerce].includes(base)&&!base?._zod)return unknown
    if(['refine','superRefine','transform'].includes(key))return base
    const args=node.arguments.map(get)
    if(args.includes(unknown))return base?._zod?base:unknown
    try{return base[key](...args)}catch{return unknown}
  }
  if(node.type==='UnaryExpression'&&node.operator==='-'){const v=get(node.argument);return typeof v==='number'?-v:unknown}
  if(node.type==='BinaryExpression'){
    const a=get(node.left),b=get(node.right)
    if(typeof a==='number'&&typeof b==='number')return {'*':a*b,'+':a+b,'-':a-b,'/':a/b}[node.operator]??unknown
  }
  return unknown
}
function raw(n){const md=origins.get(n);return md&&n?md.text.slice(n.start,n.end):''}
function requestField(n){
  const s=raw(n)
  return /^(?:req|request)\.(body|query|params)(?:\??\.([\w]+))?$/.exec(s)
}
function inferredKey(name){
  if(/^(?:ok|ready|enabled|editable|paused|valid|created|hasMore|cancelled|available|blocked|updated|deleted|saved|sent|configured|pending|locked|accepted|verified|can[A-Z]\w*)$/.test(name))return {type:'boolean'}
  if(/^(?:rev|revision|\w*Revision|limit|offset|page|total|count|attempts|bytes|height|width|tokens|added|updatedCount|size|duration|dayCount|position|order|version|statusCode)$/.test(name))return {type:'integer'}
  if(/^(?:id|[a-z]\w*(?:Id|_id)|title|name|login|kind|state|action|status|role|body|model|platform|detail|message|error|org|organization|label|reason|url|token|key|text|source|hash|mime)$/.test(name))return {type:'string'}
  return {}
}
const object=properties=>({type:'object',properties})
const array=items=>({type:'array',items})
const merge=shapes=>{
  const unique=[...new Map(shapes.map(x=>[JSON.stringify(x),x])).values()]
  return unique.length===1?unique[0]:unique.length?{anyOf:unique}:{}
}
const tableColumns=new Map()
export function registerDatabaseShapes(rows){
  for(const row of rows){
    if(!tableColumns.has(row.table_name))tableColumns.set(row.table_name,{})
    const t=row.data_type
    const type=['integer','smallint'].includes(t)?'integer':['character varying','text','uuid','timestamp with time zone','date','time without time zone','bigint','numeric'].includes(t)?'string':t==='boolean'?'boolean':t==='ARRAY'?'array':null
    tableColumns.get(row.table_name)[row.column_name]=type?{type,...(type==='array'?{items:{}}:{})}:{}
  }
}
function queryText(node,seen=new Set()){
  if(!node || seen.has(node)||seen.size>20)return ''
  if(node.type==='Identifier')return queryText(lookup(node),new Set([...seen,node]))
  if(node.type==='TaggedTemplateExpression')return queryText(node.quasi,seen)
  if(node.type==='TemplateLiteral')return node.quasis.map((q,i)=>q.value.cooked+(node.expressions[i]?queryText(node.expressions[i],new Set([...seen,node]))||'?':'')).join('')
  return node.type==='Literal'?String(node.value):''
}
function selectShape(text){
  const aliases=new Map()
  for(const r of text.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)){
    const columns=tableColumns.get(r[1])
    if(columns){aliases.set(r[1],columns);if(r[2])aliases.set(r[2],columns)}
  }
  const first=[...aliases.values()][0]||{}

  const clause=(text.match(/\bRETURNING\s+([^;\x60]+)/i)||text.match(/\bSELECT\s+([^\x60]+?)\s+FROM\b/i))?.[1]
  if(!clause)return {}
  const props={};let start=0,depth=0
  for(let i=0;i<=clause.length;i++){
    const c=clause[i];if(c==='('||c==='{')depth++;if(c===')'||c==='}')depth--
    if(i===clause.length||c===','&&depth===0){
      const col=clause.slice(start,i).trim();start=i+1
      const m=col.match(/\bAS\s+"?([\w]+)"?$/i)||col.match(/^(?:\w+\.)?(\w+)(?:::[\w ]+)?$/)
      if(m){
        const ref=col.match(/^(?:(\w+)\.)?(\w+)(?:\s+AS\s+"?[\w]+"?)?$/i)
        const columns=ref?.[1]?aliases.get(ref[1]):first
        props[m[1]]=columns?.[ref?.[2]]??inferredKey(m[1])
      }else if(col==='*')Object.assign(props,first)
      else if(/^[\w]+\.\*$/.test(col))Object.assign(props,aliases.get(col.split('.')[0]))

    }
  }
  return object(props)
}
function returns(fn){
  if(fn?.body?.type!=='BlockStatement')return fn?.body?[fn.body]:[]
  const out=[]
  visit(fn.body,n=>{
    if(n.type==='ReturnStatement'){if(n.argument)out.push(n.argument);return false}
    if(n!==fn.body && ['FunctionExpression','ArrowFunctionExpression','FunctionDeclaration'].includes(n.type))return false
  })
  return out
}
function resultShape(node,seen=new Set(),name=''){
  if(!node||seen.has(node)||seen.size>30)return inferredKey(name)
  const next=new Set([...seen,node]),get=(n,k)=>resultShape(n,next,k)
  if(['AwaitExpression','ChainExpression','TSAsExpression','ParenthesizedExpression'].includes(node.type))return get(node.argument||node.expression,name)
  if(node.type==='Literal')return node.value===null?{type:'null'}:{type:typeof node.value}
  if(node.type==='ArrayExpression')return array(merge(node.elements.filter(Boolean).map(e=>get(e))))
  if(node.type==='ObjectExpression'){
    const props={}
    for(const p of node.properties){
      if(p.type==='SpreadElement'){Object.assign(props,get(p.argument)?.properties||{});continue}
      const k=p.key.name??p.key.value;if(k!==undefined)props[k]=get(p.value,k)
    }
    return object(props)
  }
  if(node.type==='Identifier'){
    const target=lookup(node)
    return target?get(target,node.name):inferredKey(name||node.name)
  }
  if(node.type==='ConditionalExpression')return merge([get(node.consequent,name),get(node.alternate,name)])
  if(node.type==='LogicalExpression')return merge([get(node.left,name),get(node.right,name)])
  if(node.type==='MemberExpression'){
    if(node.computed){const obj=get(node.object);return obj.items??inferredKey(name)}
    const key=node.property.name
    if(key==='rows')return array(get(node.object))
    if(['length','rowCount'].includes(key))return {type:'integer'}
    const obj=get(node.object);return obj.properties?.[key]??inferredKey(name||key)
  }
  if(node.type==='UnaryExpression')return node.operator==='!'?{type:'boolean'}:inferredKey(name)
  if(node.type==='BinaryExpression')return ['==','===','!=','!==','<','>','<=','>='].includes(node.operator)?{type:'boolean'}:inferredKey(name)
  if(node.type==='TemplateLiteral')return {type:'string'}
  if(node.type==='CallExpression'){
    const callee=node.callee,key=callee.property?.name
    if(key==='send')return get(node.arguments[0])
    if(key==='execute'||key==='query')return selectShape(queryText(node.arguments[0])||raw(node.arguments[0]))
    if(key==='transaction')return merge(returns(node.arguments[0]).map(n=>get(n)))
    if(key==='map')return array(merge(returns(node.arguments[0]).map(n=>get(n))))
    if(['filter','slice','sort'].includes(key))return get(callee.object,name)
    if(callee.name==='Boolean' || ['includes','has','some','every','test'].includes(key))return {type:'boolean'}
    if(callee.name==='Number'||key==='getTime')return {type:'number'}
    if(callee.name==='String'||callee.name==='randomUUID'||['toISOString','join','digest'].includes(key))return {type:'string'}
    const callback=node.arguments.find(a=>['ArrowFunctionExpression','FunctionExpression'].includes(a.type))
    if(callback)return merge(returns(callback).map(n=>get(n)))
    const def=callee.type==='Identifier'&&lookup(callee)
    if(def?.body)return merge(returns(def).map(n=>get(n,name)))
  }
  return inferredKey(name)
}
export function describeRoute(route){
  const sites=getCallSites(18)
  let def
  for(const site of sites){
    const file=site.scriptName?.startsWith('file:')?fileURLToPath(site.scriptName):site.scriptName
    if(!file?.startsWith(serverDirectory) || file===fileURLToPath(import.meta.url))continue
    const m=source(file)
    const candidates=m.routes.filter(r=>r.node.callee.property.name===String(route.method).toLowerCase() && r.start<=site.lineNumber && r.end>=site.lineNumber)
    if(candidates.length){def=candidates[0].node;break}
  }
  if(!def)return {}
  const candidate=def.arguments.at(-1),handler=candidate.type==='Identifier'?lookup(candidate)??candidate:candidate,fields={body:null,query:object({}),params:object({})}
  const attach=(part,key,shape)=>{
    if(!key){fields[part]=shape;return}
    const obj=fields[part]??object({});obj.properties??={};obj.properties[key]=shape;fields[part]=obj
  }
  visit(handler,n=>{
    if(n.type==='VariableDeclarator' && n.id.type==='ObjectPattern'){
      const m=requestField(n.init)
      if(m&&!m[2])for(const field of n.id.properties){
        const key=field.key?.name;if(key)attach(m[1],key,fields[m[1]]?.properties?.[key]??inferredKey(key))
      }
    }
    if(n.type==='MemberExpression'){
      const m=requestField(n)
      if(m?.[2])attach(m[1],m[2],fields[m[1]]?.properties?.[m[2]]??inferredKey(m[2]))
    }
    if(n.type!=='CallExpression' || !['parse','safeParse'].includes(n.callee.property?.name))return
    const m=requestField(n.arguments[0]);if(!m)return
    const schema=format(valueOf(n.callee.object));if(Object.keys(schema).length)attach(m[1],m[2],schema)
  })
  function delegated(fn,parameter,part,depth=0){
    if(!fn?.body||!parameter||depth>3)return
    visit(fn.body,n=>{
      if(n.type!=='CallExpression')return
      if(['parse','safeParse'].includes(n.callee.property?.name) && n.arguments[0]?.name===parameter){
        const shape=format(valueOf(n.callee.object))
        if(Object.keys(shape).length)attach(part,null,shape)
      }
      if(n.callee.type==='Identifier'){
        const i=n.arguments.findIndex(a=>a.name===parameter),target=lookup(n.callee)
        if(i>=0)delegated(target,target?.params?.[i]?.name,part,depth+1)
      }
    })
  }
  visit(handler,n=>{
    if(n.type!=='CallExpression'||n.callee.type!=='Identifier')return
    const target=lookup(n.callee)
    n.arguments.forEach((v,i)=>{const m=requestField(v);if(m&&!m[2])delegated(target,target?.params?.[i]?.name,m[1])})
  })
  const successCodes=new Set(),mimes=new Set(),headers=new Set()
  visit(handler,n=>{
    if(n.type==='CallExpression' && n.callee.property?.name==='code'){
      visit(n.arguments[0],x=>{if(x.type==='Literal'&&x.value>=200&&x.value<300)successCodes.add(String(x.value))})
    }
    if(n.type==='CallExpression' && n.callee.property?.name==='type' && typeof n.arguments[0]?.value==='string')mimes.add(n.arguments[0].value.split(';')[0])
    if(n.type==='MemberExpression' && raw(n.object)==='req.headers'){
      const key=n.property.value||n.property.name
      if(key && !['cookie','if-match','x-editor-request'].includes(key))headers.add(key)
    }
  })
  const results=returns(handler).map(n=>resultShape(n))
  return {...fields,response:merge(results),successCodes:[...successCodes],mimes:[...mimes],headers:[...headers],source:origins.get(def).file.slice(root.length)}
}
