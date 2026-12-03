import {useState} from 'react'
import {api} from './Access'
import {planningDate} from './planning-date'

export function JointPlan({organizations,from,to,onApplied}){
  const [scope,setScope]=useState(organizations.map(o=>o.id)),[rows,setRows]=useState(null)
  const [selected,setSelected]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const [overrides,setOverrides]=useState({})
  async function replace(row){
    setBusy(true)
    try{
      const keep=rows.filter(r=>r.org===row.org && r.id!==row.id)
      const next={...overrides,[row.org]:{pins:keep,excluded:[...(overrides[row.org]?.excluded||[]),row.id]}}
      const candidates=await api('/joint-plan/preview','POST',{organizations:[row.org],from,to,options:next})
      const alternative=candidates.find(r=>r.date===row.date && !keep.some(k=>k.id===r.id))
      if(!alternative){setMessage('Для этого слота другой подходящей темы нет.');return}
      setRows(rows.map(r=>r.id===row.id?alternative:r));setSelected(selected.map(id=>id===row.id?alternative.id:id));setOverrides(next);setMessage('')
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  const toggle=(values,id)=>values.includes(id)?values.filter(v=>v!==id):[...values,id]
  async function submit(apply){
    setBusy(true)
    try{
      const payload={organizations:scope,from,to,options:apply?overrides:{}}
      if(apply)payload.selected=rows.filter(row=>selected.includes(row.id))
      const result=await api('/joint-plan/'+(apply?'apply':'preview'),'POST',payload)
      setRows(apply?null:result);setSelected([]);setOverrides({})
      setMessage(apply?'Запланировано материалов: '+result.scheduled:result.length?'':'Подходящих идей в выбранном периоде нет.')
      if(apply)await onApplied()
    }catch(error){setMessage(error.message)}finally{setBusy(false)}
  }
  return <details><summary>Общий план учреждений</summary><fieldset disabled={busy}>
    {organizations.map(o=><label key={o.id}><input type="checkbox" checked={scope.includes(o.id)} onChange={()=>{setScope(toggle(scope,o.id));setRows(null)}}/>{o.name}</label>)}
    <button disabled={!scope.length} type="button" onClick={()=>submit(false)}>Подобрать идеи учреждений</button>
    {rows?.map(row=><label key={row.id}><input type="checkbox" checked={selected.includes(row.id)} onChange={()=>setSelected(toggle(selected,row.id))}/>
      <time dateTime={row.date}>{planningDate(row.date)}</time> · {organizations.find(o=>o.id===row.org)?.name} · {row.title} <button type="button" onClick={e=>{e.preventDefault();replace(row)}}>Заменить эту тему</button></label>)}
    {rows?.length>0 && <button type="button" disabled={!selected.length} onClick={()=>submit(true)}>Внести выбранные строки общего плана</button>}
    {message && <p role="status">{message}</p>}
  </fieldset></details>
}
