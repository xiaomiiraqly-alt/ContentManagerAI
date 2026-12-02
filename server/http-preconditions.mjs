const strictVersion=Symbol('v1 HTTP contract')

export function rewriteApiVersion(raw){
  const path=raw.url||'/'
  if(/^\/(?:api\/)?v1(?:\/|\?|$)/.test(path)){
    raw[strictVersion]=true
    return path.replace(/^\/(?:api\/)?v1(?=\/|\?|$)/,'/api')
  }
  return path
}

export function readCondition(req,field,fail){
  const tag=req.headers['if-match']
  if(!field){
    if(tag!==undefined)fail(400,'Для этого ресурса If-Match не определён')
    return null
  }
  if(tag===undefined){
    if(req.raw[strictVersion])fail(428,'Для изменения версии передайте If-Match')
    return null
  }
  if(!req.body || typeof req.body!=='object' || Array.isArray(req.body)||Buffer.isBuffer(req.body))
    fail(400,'Для проверки версии нужен объект JSON')
  const raw=tag.trim(),revision=req.body[field]
  const expression=/^(?:W\/)?"[^"\x00-\x20\x7f]*"(?:\s*,\s*(?:W\/)?"[^"\x00-\x20\x7f]*")*$/
  if(raw!=='*' && !expression.test(raw))fail(400,'Неверный формат If-Match')
  const versions=raw==='*'?[]:[...raw.matchAll(/(?:W\/)?"[^"]*"/g)].map(m=>/^"(0|[1-9]\d*)"$/.exec(m[0]))
    .filter(Boolean).map(m=>Number(m[1])).filter(Number.isSafeInteger)
  if(raw!=='*' && !versions.length)fail(412,'Указанный тег не совпадает с версией ресурса')
  if(revision!==undefined && (!Number.isSafeInteger(revision)||raw!=='*'&&!versions.includes(revision)))fail(412,'Версия заголовка отличается от версии формы')
  return {versions,wildcard:raw==='*',revision,field}
}

export async function bindCondition(req,field,lookup,fail){
  const condition=readCondition(req,field,fail)
  if(!condition)return
  let value=condition.revision
  if(value===undefined){
    if(!condition.wildcard && condition.versions.length===1)value=condition.versions[0]
    else value=await lookup(req)
  }
  if(!Number.isSafeInteger(value))fail(412,'Не удалось сопоставить указанный тег с текущей версией ресурса')
  if(condition.wildcard && value===0)fail(412,'Для If-Match требуется существующая версия ресурса')
  if(!condition.wildcard && !condition.versions.includes(value))fail(412,'Версия ресурса изменилась')
  req.body[field]=value
  req.versionCondition=condition
}
