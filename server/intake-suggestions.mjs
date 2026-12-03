import {z} from 'zod'
import {sql} from 'drizzle-orm'
const short=z.string().trim().max(500)
export const suggested=z.object({date:z.union([z.literal(''),z.iso.date()]).default(''),place:short.default(''),participants:short.default(''),
  result:short.default(''),rubric:z.string().max(120).default(''),organization:z.string().max(120).default(''),channels:z.array(z.string().max(64)).max(32).default([]),
  versions:z.array(z.string().trim().min(1).max(180)).max(8).default([])})
export async function intakeChoices(db,org,actor){
 const channels=(await db.execute(sql`SELECT DISTINCT platform FROM channels WHERE org_id=${org} ORDER BY platform`)).rows.map(c=>c.platform)
 const rubrics=(await db.execute(sql`SELECT name FROM editorial_rubrics WHERE org_id=${org} AND state='active' ORDER BY name`)).rows.map(c=>c.name)
 const organizations=(await db.execute(sql`SELECT o.id,o.name FROM organizations o JOIN memberships m ON m.org_id=o.id WHERE m.user_id=${actor.id} ORDER BY o.id`)).rows
 return {channels,rubrics,organizations}
}
const months=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
export function literalDetails(parts){
 const text=parts.join('\n')
 const found=text.match(new RegExp('(\\d{1,2})\\s+('+months.join('|')+')(?:\\s+(\\d{4}))?', 'iu'))
 const iso=found?.[3]?[found[3],String(months.indexOf(found[2].toLocaleLowerCase('ru'))+1).padStart(2,'0'),found[1].padStart(2,'0')].join('-'):
   text.match(/\d{4}-\d{2}-\d{2}/)?.[0]
 const person=text.match(/(?:\d+|один|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять)\s+(?:наблюдател|инспектор|участник|волонт[её]р|сотрудник|специалист|школьник|эколог)[а-яё]*/iu)
 return {date:z.iso.date().safeParse(iso).success?iso:'',dateEvidence:found?.[0]||iso||'',participants:person?.[0]||''}
}
export function normalizeSuggestions(input,options,parts){
 const date=z.iso.date().safeParse(input?.date)
 const s=suggested.parse({...input,date:date.success?date.data:'',versions:Array.isArray(input?.versions)?
    input.versions.filter(t=>typeof t==='string' && t.trim()).slice(0,8).map(t=>t.trim().slice(0,180)):[]})
 const [year,month,day]=s.date.split('-')
 const dates=[s.date,day+'.'+month+'.'+year,Number(day)+' '+months[Number(month)-1]+' '+year]
 const exact=value=>value && /\p{L}/u.test(value) && parts.some(p=>p.includes(value))?value:''
 const verifiedNumbers=new Set(parts.flatMap(p=>p.match(/\d+/g)||[]))
 const versions=s.versions.filter(title=>/[а-яё]{3,}/iu.test(title) && (title.match(/\d+/g)||[]).every(n=>verifiedNumbers.has(n)))
 return {...s,versions,date:s.date && parts.some(p=>dates.some(d=>p.toLocaleLowerCase('ru').includes(d)))?s.date:'',place:exact(s.place),
  participants:exact(s.participants),result:exact(s.result),organization:options.organizations.some(o=>o.id===s.organization)?s.organization:'',
  rubric:options.rubrics.includes(s.rubric)?s.rubric:'',channels:[...new Set(s.channels.filter(p=>options.channels.includes(p)))]}
}

export function intakeModelSchema(claims,choices,others){
 const string={type:'string',maxLength:200}
 const list=(items,maxItems)=>({type:'array',items,maxItems})
 const one=values=>({type:'string',enum:[...new Set(['',...values])]})
 const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
 const only=values=>({type:'string',enum:[...new Set(values.length?values:[''])]})
 return object({claims:list(only(claims.slice(0,40)),Math.min(12,claims.length)),suggestion:object({
   date:{type:'string',pattern:'^(|[0-9]{4}-[0-9]{2}-[0-9]{2})$'},place:string,participants:string,result:string,rubric:one(choices.rubrics),
   organization:one(choices.organizations.map(o=>o.id)),channels:list(only(choices.channels),Math.min(choices.channels.length,8)),versions:list(string,3)}),
   similar:list(only(others.map(r=>r.id)),Math.min(others.length,5))})
}
