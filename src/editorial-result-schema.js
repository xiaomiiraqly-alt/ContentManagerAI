import {z} from 'zod'
export function resultSchema(value){
  if(!value)return null
  let nodes=0
  function visit(v,depth){
    if(!v || typeof v!=='object' || Array.isArray(v)||depth>6||++nodes>80)throw new Error('Слишком сложная схема результата.')
    const keys=['type','properties','required','additionalProperties','items','enum','minimum','maximum','maxLength','minLength','maxItems','minItems','description']
    if(Object.keys(v).some(k=>!keys.includes(k)) || !['object','array','string','number','integer','boolean','null'].includes(v.type))throw new Error('Неподдерживаемое поле JSON Schema.')
    if(v.type==='object'){
      if(!v.properties || typeof v.properties!=='object' || Array.isArray(v.properties))throw new Error('Объекту нужны properties.')
      for(const [name,child] of Object.entries(v.properties)){
        if(!name.trim() || name.length>80 || ['__proto__','constructor','prototype'].includes(name))throw new Error('Недопустимый ключ результата.')
        visit(child,depth+1)
      }
      if(v.required?.some(k=>!Object.hasOwn(v.properties,k)))throw new Error('Неизвестный обязательный ключ.')
    }
    if(v.type==='array')visit(v.items,depth+1)
  }
  visit(value,0)
  if(value.type!=='object')throw new Error('Корневым значением должен быть объект.')
  return z.fromJSONSchema(value)
}
