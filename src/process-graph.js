const maxResult=30000
const maxSteps=64
const background=new Set(['model','search','render','quality','fact','handoff','delivery','attach'])
const kinds=new Set(['input','template','approval',...background])
const scheduled=new Set(['queued','running','deferred'])
const statuses=new Set(['pending','waiting','continued','stopped','done','skipped','failed',...scheduled])
const final=new Set(['done','continued','failed','skipped','stopped'])
const reserved=new Set([...Object.getOwnPropertyNames(Object.prototype),'prototype','input'])
const token=/{{\s*([A-Za-z][A-Za-z0-9_-]{0,63})\s*}}/g

function record(value){
  if(!value||typeof value!=='object')return false
  const proto=Object.getPrototypeOf(value)
  return (proto===null||proto===Object.prototype) && !Object.keys(value).some(key=>['constructor','prototype','__proto__'].includes(key))
}

function shortText(value,limit){
  return typeof value==='string' && value.trim().length>0 && value.length<=limit
}

function orderedSteps(steps){
  const remaining=new Map(steps.map(step=>[step.id,step]))
  const ordered=[]
  while(remaining.size){
    const previous=remaining.size
    for(const [id,step] of remaining){
      if(step.needs.some(dep=>remaining.has(dep)))continue
      ordered.push(step)
      remaining.delete(id)
    }
    if(previous===remaining.size)return null
  }
  return ordered
}

export function validateProcess(blueprint){
  if(!record(blueprint)||!shortText(blueprint.name,180))return 'Введите название процесса длиной до 180 символов'
  if(blueprint.trigger!==undefined && !['manual','calendar'].includes(blueprint.trigger))return 'Неизвестный триггер запуска'
  const {steps}=blueprint
  if(!Array.isArray(steps)||!steps.length||steps.length>maxSteps)return 'В процессе должно быть от 1 до 64 шагов'
  const ids=new Set()
  for(const step of steps){
    if(!record(step)||typeof step.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(step.id)||reserved.has(step.id))
      return 'У шага недопустимый идентификатор'
    if(ids.has(step.id))return 'Идентификатор шага повторяется: '+step.id
    ids.add(step.id)
  }
  for(const step of steps){
    if(!shortText(step.label,180)||!kinds.has(step.kind))return 'Проверьте название и тип шага '+step.id
    if(!Array.isArray(step.needs)||step.needs.length>=maxSteps||step.needs.some(dep=>!ids.has(dep)||dep===step.id)||new Set(step.needs).size!==step.needs.length)
      return 'Проверьте список зависимостей шага '+step.id
    if(typeof step.template!=='string'||step.template.length>8000)return 'Шаблон шага '+step.id+' должен быть строкой до 8000 символов'
    if(step.kind==='attach' && !step.needs.some(id=>steps.some(s=>s.id===id && s.kind==='render')))return 'Прикрепление требует предшествующий шаг экспорта фотографий'
    if(step.kind==='delivery' && (!shortText(step.channel,64)||!step.needs.some(id=>steps.some(s=>s.id===id && s.kind==='approval'))))return 'Доставка требует площадку и непосредственный шаг ручного подтверждения'
    if(step.stopWhen!==undefined && (!record(step.stopWhen)||!['equals','contains','missing','different'].includes(step.stopWhen.operator)||!shortText(step.stopWhen.value,2000)))return 'Укажите условие остановки и значение'
    if(step.onFailure!==undefined && !['stop','continue','skip'].includes(step.onFailure))return 'Неизвестное действие при ошибке'
    if(step.maxAttempts!==undefined && (!Number.isInteger(step.maxAttempts)||step.maxAttempts<1||step.maxAttempts>20))return 'Укажите от 1 до 20 попыток'
    if(step.kind==='model'){
      if(!shortText(step.promptVersion,120))return 'Укажите версию промпта шага '+step.id
      if(!step.template.trim())return 'Введите промпт модельного шага '+step.id
      if(step.model!==undefined&&(typeof step.model!=='string'||step.model.length>200))
        return 'Имя модели шага '+step.id+' должно быть строкой до 200 символов'
    }
    if(step.condition!==undefined){
      const condition=step.condition
      if(!record(condition)||!step.needs.includes(condition.step)||typeof condition.equals!=='string'||condition.equals.length>maxResult)
        return 'Условие должно сравнивать результат зависимости шага '+step.id+' со строкой'
    }
    if(/{{|}}/.test(step.template.replace(token,'')))return 'Некорректная подстановка в шаге '+step.id
    for(const [,key] of step.template.matchAll(token)){
      if(key!=='input'&&!step.needs.includes(key))return 'Подстановка '+key+' отсутствует среди зависимостей шага '+step.id
    }
  }
  return orderedSteps(steps)?null:'Шаги образуют цикл зависимостей'
}

function render(template,input,state){
  const parts=[]
  let length=0,last=0
  for(const match of template.matchAll(token)){
    const value=match[1]==='input'?input:state[match[1]].result
    const literal=template.slice(last,match.index)
    length+=literal.length+value.length
    if(length>maxResult)throw new RangeError('Результат шага превышает 30000 символов')
    parts.push(literal,value)
    last=match.index+match[0].length
  }
  if(length+template.length-last>maxResult)throw new RangeError('Результат шага превышает 30000 символов')
  parts.push(template.slice(last))
  return parts.join('')
}

export function advanceProcess(blueprint,state,input){
  const error=validateProcess(blueprint)
  if(error)throw new TypeError(error)
  if(typeof input!=='string'||input.length>maxResult)throw new TypeError('Вход процесса должен быть строкой до 30000 символов')
  if(!record(state))throw new TypeError('Некорректное состояние процесса')
  const next={}
  function stopReason(){
    for(const node of blueprint.steps){
      const predicate=node.stopWhen,step=next[node.id]??state[node.id]
      if(!predicate || !['done','continued'].includes(step?.status))continue
      const value=step.result||'',wanted=predicate.value
      const matched={equals:value===wanted,contains:value.includes(wanted),missing:!value.includes(wanted),different:value!==wanted}
      if(matched[predicate.operator])return 'Сработало условие остановки этапа «'+node.label+'»'
    }
    return null
  }
  for(const step of orderedSteps(blueprint.steps)){
    const current=Object.hasOwn(state,step.id)?state[step.id]:{status:'pending'}
    if(!record(current)||!statuses.has(current.status)||(current.status==='done'&&typeof current.result!=='string')||
      (current.result!==undefined&&(typeof current.result!=='string'||current.result.length>maxResult))||
      (current.error!==undefined&&(typeof current.error!=='string'||current.error.length>maxResult))||
      (current.status==='waiting'&&step.kind!=='approval')||(scheduled.has(current.status)&&!background.has(step.kind)))throw new TypeError('Некорректное состояние шага '+step.id)
    next[step.id]={...current}
    const stopped=stopReason()
    if(stopped && !final.has(current.status)){next[step.id]={status:'stopped',reason:stopped};continue}
    if(current.held || final.has(current.status)||scheduled.has(current.status))continue
    if(step.needs.some(id=>next[id].held))continue
    const dependencies=step.needs.map(id=>next[id].status)
    if(dependencies.includes('skipped')){
      next[step.id]={status:'skipped'}
      continue
    }
    if(!dependencies.every(status=>status==='done'||status==='continued'))continue
    if(step.condition && next[step.condition.step].result!==step.condition.equals){
      next[step.id]={status:'skipped'}
      continue
    }
    if(step.kind==='input'){
      next[step.id]={status:'done',result:input}
      continue
    }
    try{
      const result=render(step.template,input,next)
      if(background.has(step.kind)){
        next[step.id]={status:'queued',prompt:result,promptVersion:step.promptVersion,model:step.model||''}
      }else{
        next[step.id]={status:step.kind==='approval'?'waiting':'done',result}
      }
    }catch(cause){
      if(!(cause instanceof RangeError))throw cause
      next[step.id]={status:'failed',error:cause.message}
    }
  }
  const reason=stopReason()
  if(reason)for(const id of Object.keys(next))if(!final.has(next[id].status))next[id]={status:'stopped',reason}
  return next
}
