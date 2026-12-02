import {useEffect,useState} from 'react'
import {api} from './Access'

export default function EcologyCalendar({organizations,scope,today,onOpen}) {
  const [dates,setDates]=useState([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [form,setForm]=useState(false)
  const [all,setAll]=useState(false)
  useEffect(()=>{
    let active=true
    api('/ecology-dates').then(rows=>{if(active)setDates(rows)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[])
  const scoped=dates.filter(row=>scope==='all' || row.org_id===scope)
  const due=scoped.filter(row=>!row.material_id && row.suggest_on<=today && today<=row.event_date)
  async function save(event) {
    event.preventDefault()
    const fields=Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true);setError('')
    try {
      await api('/ecology-dates','POST',{...fields,id:crypto.randomUUID(),lead:Number(fields.lead)})
      setForm(false)
      setDates(await api('/ecology-dates'))
    } catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  async function open(row) {
    setBusy(true);setError('')
    try {
      const {id}=await api('/ecology-dates/'+row.id+'/draft','POST',{})
      setDates(previous=>previous.map(item=>item.id===row.id?{...item,material_id:id}:item))
      await onOpen(id)
    } catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <details className="analysis-panel mb-3">
    <summary>Экологический календарь{due.length>0 && ' · пора подготовить: '+due.length}</summary>
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="secondary" onClick={()=>setForm(!form)}>{form?'Закрыть форму':'Добавить экологическую дату'}</button>
        <button type="button" className="secondary" aria-pressed={all} onClick={()=>setAll(!all)}>{all?'Показать предложения':'Все даты'}</button>
      </div>
      {form && <form className="fields" onSubmit={save}>
        <label>Организация события<select key={scope} name="org" defaultValue={scope==='all'?organizations[0]?.id:scope}>
          {organizations.filter(o=>scope==='all' || scope===o.id).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <label>Название события<input name="title" required maxLength={180}/></label>
        <label>Дата события<input name="date" type="date" required/></label>
        <label>За сколько дней предложить тему<input name="lead" type="number" min="0" max="365" defaultValue="7" required/></label>
        <label>Ссылка на источник<input name="url" type="url" required maxLength={2048}/></label>
        <label>Дата источника<input name="sourceDate" type="date" required/></label>
        <label className="wide">Выдержка из источника<textarea name="excerpt" required maxLength={4000}/></label>
        <button className="secondary" disabled={busy}>Сохранить дату</button>
      </form>}
      {(all?scoped:due).length===0 && <small>{all?'В календаре пока нет дат.':'На сегодня предложений по экологическим датам нет.'}</small>}
      {(all?scoped:due).map(row=><article key={row.id} className="grid gap-1">
        <strong>{row.title}</strong><span>Дата события · <time dateTime={row.event_date}>{row.event_date}</time></span>
        <small>{organizations.find(org=>org.id===row.org_id)?.name} · начать подготовку {row.suggest_on}</small>
        <a href={row.source_url} target="_blank" rel="noreferrer">Источник события</a>
        <button type="button" className="secondary" disabled={busy} onClick={()=>open(row)}>{row.material_id?'Открыть материал':'Создать черновик по событию'}</button>
      </article>)}
      {error && <small role="alert">{error}</small>}
    </div>
  </details>
}
