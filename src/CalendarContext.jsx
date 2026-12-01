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
