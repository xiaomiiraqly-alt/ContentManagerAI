import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'
export function useCalendarContext(posts){
 const [rows,setRows]=useState({})
 useEffect(()=>{let active=true
  const load=()=>api('/calendar-context').then(data=>{if(active)setRows(data)}).catch(()=>{})
  load();const timer=setInterval(load,60000);return ()=>{active=false;clearInterval(timer)}
 },[posts])
 return rows
}
export function CalendarContext({value}){
 if(!value)return null
 return <>{[['Ответственные',value.people],['Поводы',value.events],['Связанные материалы',value.related],
   ['Недоступные вложения',value.missing],['Нужно вложение',value.empty.map(p=>platforms[p]||p)]].map(([label,rows])=>rows.length?
   <small key={label} className="block">{label} · {rows.join(', ')}</small>:null)}</>
}

export function GroupedCalendarList({days,posts,mode,organizations,card,milestones,open}){
 const dates=new Set(days),groups=new Map()
 const add=(name,day,entry)=>{
  if(!groups.has(name))groups.set(name,new Map())
  const rows=groups.get(name)
  if(!rows.has(day))rows.set(day,[])
  rows.get(day).push(entry)
 }
 const names=p=>mode==='org'?[organizations.find(o=>o.id===p.organization)?.name||p.organization]:
  [...new Set(p.platforms??[p.platform])].map(k=>platforms[k]||k)
 for(const p of posts.filter(p=>dates.has(p.date)).sort((a,b)=>(a.time||'99').localeCompare(b.time||'99'))){
  for(const name of names(p))add(name,p.date,card(p))
 }
 for(const [day,items] of milestones){
  if(!dates.has(day))continue
  for(const {post,field,label} of items)for(const name of names(post))add(name,day,<button key={post.id+field} type="button" onClick={()=>open(post)}>{label} · {post.title}</button>)
 }
 return <div>{[...groups].sort(([a],[b])=>a.localeCompare(b,'ru')).map(([name,rows])=><section key={name}><h3>{name}</h3>
  {[...rows].sort(([a],[b])=>a.localeCompare(b)).map(([day,items])=><div key={day}><time dateTime={day}>{day}</time>{items}</div>)}</section>)}
  {!groups.size && <p>В выбранном периоде материалов нет.</p>}</div>
}
