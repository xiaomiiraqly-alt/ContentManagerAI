import {sql} from 'drizzle-orm'

const list=value=>(value||'').trim().split(/[\s,;]+/).filter(Boolean)
const dayNumber=date=>Date.parse(date+'T00:00:00Z')/86400000
export async function rubricPlanner(tx,org,from,to){
 const rules=(await tx.execute(sql`SELECT name,to_jsonb(r)->'details' AS details FROM editorial_rubrics r WHERE org_id=${org}`)).rows
 const byName=new Map(rules.map(r=>[r.name,r.details||{}]))
 const maxInterval=Math.max(7,...rules.map(r=>Number(r.details?.interval)||0))
 const rows=(await tx.execute(sql`SELECT id,content->>'tag' AS name,planned_on::text AS day FROM materials WHERE org_id=${org} AND planned_on
   BETWEEN ${from}::date-${maxInterval}::int AND ${to}::date+${maxInterval}::int`)).rows
 const dates=new Map()
 function add(id,name,day){
   if(!dates.has(name))dates.set(name,[])
   dates.get(name).push({id,day:dayNumber(day)})
 }
 rows.forEach(row=>add(row.id,row.name,row.day))
 function preference(idea,day,platforms){
   const rules=byName.get(idea.content.tag)||{},channels=list(rules.channels)
   if(channels.length && platforms.some(p=>!channels.includes(p)))return null
   const month=Number(day.slice(5,7)),months=list(rules.season).map(Number).filter(n=>n>=1&&n<=12)
   if(months.length&&!months.includes(month))return null
   const at=dayNumber(day),other=(dates.get(idea.content.tag)||[]).filter(r=>r.id!==idea.id)
   if(Number(rules.interval)>0&&other.some(r=>Math.abs(at-r.day)<Number(rules.interval)))return null
   const weekday=new Date(at*86400000).getUTCDay()||7
   const preferred=list(rules.schedule).map(Number).includes(weekday)?10:0
   const frequency=Number(rules.frequency)||0
   const weekly=other.filter(r=>r.day<=at&&r.day>at-7).length
   const priority={'Высокий':10,'Обычный':0,'Низкий':-10}
   return (priority[rules.priority]||0)+(priority[idea.content.ideaDetails?.priority]||0)+preferred+(frequency>0 && weekly<frequency?5:0)
 }
 return {preference,add}
}
