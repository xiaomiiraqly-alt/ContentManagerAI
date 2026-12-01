import {useState} from 'react'
import {api} from './Access'

export function JointPlan({organizations,from,to,onApplied}){
  const [scope,setScope]=useState(organizations.map(o=>o.id)),[rows,setRows]=useState(null)
  const [selected,setSelected]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const toggle=(values,id)=>values.includes(id)?values.filter(v=>v!==id):[...values,id]
  async function submit(apply){
    setBusy(true)
    try{
      const payload={organizations:scope,from,to}
      if(apply)payload.selected=rows.filter(row=>selected.includes(row.id))
      const result=await api('/joint-plan/'+(apply?'apply':'preview'),'POST',payload)
      setRows(apply?null:result);setSelected([])
      setMessage(apply?'Запланировано материалов: '+result.scheduled:result.length?'':'Подходящих идей в выбранном периоде нет.')
      if(apply)await onApplied()
    }catch(error){setMessage(error.message)}finally{setBusy(false)}
  }
  return <details><summary>Общий план учреждений</summary><fieldset disabled={busy}>
    {organizations.map(o=><label key={o.id}><input type="checkbox" checked={scope.includes(o.id)} onChange={()=>{setScope(toggle(scope,o.id));setRows(null)}}/>{o.name}</label>)}
    <button disabled={!scope.length} type="button" onClick={()=>submit(false)}>Подобрать идеи учреждений</button>
    {rows?.map(row=><label key={row.id}><input type="checkbox" checked={selected.includes(row.id)} onChange={()=>setSelected(toggle(selected,row.id))}/>
      {row.date} · {organizations.find(o=>o.id===row.org)?.name} · {row.title}</label>)}
    {rows?.length>0 && <button type="button" disabled={!selected.length} onClick={()=>submit(true)}>Внести выбранные строки общего плана</button>}
    {message && <p role="status">{message}</p>}
  </fieldset></details>
}
