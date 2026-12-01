import {useRef,useState} from 'react'
import {api} from './Access'

export function CalendarBatch({materials,onUpdated}){
  const [picked,setPicked]=useState([]),[field,setField]=useState('date'),[value,setValue]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false)
  const mutation=useRef('')
  const change=fn=>{mutation.current='';fn();setMsg('')}
  async function act(copy){
    setBusy(true);setMsg('')
    try{
      const payload={items:picked,copy,...(!copy?{[field]:value}:{})}
      const serialized=JSON.stringify(payload)
      if(mutation.current.key!==serialized)mutation.current={key:serialized,id:crypto.randomUUID()}
      await api('/calendar-changes','POST',{...payload,id:mutation.current.id})
      await onUpdated();setPicked([]);setMsg(copy?'Копии сохранены в банке идей.':'Изменения сохранены.')
    }catch(e){setMsg(e.message)}finally{setBusy(false)}
  }
  return <details className="analysis-panel"><summary>Копирование и изменение карточек</summary>
    <fieldset disabled={busy}><legend>Выбранные карточки</legend><div className="max-h-52 overflow-auto">
      {materials.map(p=><label key={p.id}><input type="checkbox" checked={picked.some(i=>i.id===p.id)}
        onChange={e=>change(()=>setPicked(prev=>e.target.checked?[...prev,{id:p.id,revision:p.revision}]:prev.filter(i=>i.id!==p.id)))}/> {p.title} · {p.date||'банк идей'}</label>)}
    </div><button type="button" className="secondary" disabled={!picked.length} onClick={()=>act(true)}>Создать копии в банке идей</button>
    <label>Изменить параметр<select value={field} onChange={e=>change(()=>{setField(e.target.value);setValue('')})}><option value="date">Дата публикации</option>
      <option value="tag">Рубрика</option><option value="format">Формат</option></select></label>
    <label>Новое значение<input type={field==='date'?'date':'text'} value={value} onChange={e=>change(()=>setValue(e.target.value))}/></label>
    <button type="button" className="primary" disabled={!picked.length} onClick={()=>act(false)}>Применить к выбранным черновикам</button>
    </fieldset>{msg && <p role="status">{msg}</p>}
  </details>
}
