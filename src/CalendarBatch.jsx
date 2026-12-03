import {useRef,useState} from 'react'
import {api} from './Access'
import {planningDate} from './planning-date'
import './planning-forms.css'

const changes={
  date:{label:'Дата публикации',clear:'Убрать дату и вернуть черновики в банк идей'},
  tag:{label:'Рубрика',clear:'Очистить рубрику у выбранных черновиков'},
  format:{label:'Формат',clear:'Очистить формат у выбранных черновиков'}
}

export function CalendarBatch({materials,onUpdated}){
  const [picked,setPicked]=useState([]),[field,setField]=useState('date'),[value,setValue]=useState('')
  const [clear,setClear]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const mutation=useRef(null),sending=useRef(false)
  function change(fn){mutation.current=null;fn();setMessage('');setError('')}
  async function act(copy){
    if(sending.current || !picked.length || (!copy && !clear && !value.trim()))return
    sending.current=true;setBusy(true);setMessage('');setError('')
    try{
      const payload={items:picked,copy,...(!copy?{[field]:clear?'':value}:{})}
      const serialized=JSON.stringify(payload)
      if(mutation.current?.key!==serialized)mutation.current={key:serialized,id:crypto.randomUUID()}
      await api('/calendar-changes','POST',{...payload,id:mutation.current.id})
      await onUpdated()
      setPicked([]);setMessage(copy?'Копии сохранены в банке идей.':'Изменения сохранены.')
    }catch(e){setError(e.message)}
    finally{sending.current=false;setBusy(false)}
  }
  return <details className="analysis-panel batch-planning"><summary>Копирование и изменение карточек</summary>
    <fieldset className="batch-selection" disabled={busy}>
      <legend>Выберите карточки</legend>
      <div className="batch-choices">{materials.map(p=><label key={p.id}>
        <input type="checkbox" checked={picked.some(i=>i.id===p.id)} onChange={e=>{
          const checked=e.target.checked
          change(()=>setPicked(prev=>checked?[...prev,{id:p.id,revision:p.revision}]:prev.filter(i=>i.id!==p.id)))
        }}/>
        <span>{p.title}<small>{p.date?planningDate(p.date):'Банк идей'}</small></span>
      </label>)}</div>
      {!materials.length && <p>Для выбранных условий карточек нет.</p>}
      <div className="batch-selection-actions">
        <span role="status">Выбрано карточек: {picked.length}</span>
        <button type="button" className="secondary" disabled={!picked.length} onClick={()=>act(true)}>Создать копии в банке идей</button>
      </div>
    </fieldset>
    <form onSubmit={e=>{e.preventDefault();act(false)}}>
      <fieldset disabled={busy}><legend>Изменение черновиков</legend>
        <div className="batch-change-fields planning-fields">
          <label>Изменить параметр<select value={field} onChange={e=>change(()=>{setField(e.target.value);setValue('');setClear(false)})}>
            {Object.entries(changes).map(([key,item])=><option key={key} value={key}>{item.label}</option>)}
          </select></label>
          <label>Новое значение{!clear && ' (обязательно)'}<input type={field==='date'?'date':'text'} required={!clear} disabled={clear} value={clear?'':value} maxLength={120}
            onChange={e=>change(()=>setValue(e.target.value))}/></label>
          <button type="submit" className="primary" disabled={!picked.length || (!clear && !value.trim())}>Применить к выбранным черновикам</button>
        </div>
        <label className="batch-clear"><input type="checkbox" checked={clear} onChange={e=>change(()=>setClear(e.target.checked))}/>{changes[field].clear}</label>
      </fieldset>
    </form>
    {busy && <p role="status">Сохранение…</p>}{message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
  </details>
}
