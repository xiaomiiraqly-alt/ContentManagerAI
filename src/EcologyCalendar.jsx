import {useEffect,useState} from 'react'
import {EcologyIssues,ecologyPatterns} from './EcologyIssues'
import {api} from './Access'

const observances=[
  ['Всемирный день дикой природы','03-03','2013-12-20','https://www.un.org/en/observances/world-wildlife-day','3 March, World Wildlife Day'],
  ['Международный день биологического разнообразия','05-22','2000-12-20','https://www.un.org/en/observances/biological-diversity-day','22 May, International Day for Biological Diversity'],
  ['Всемирный день окружающей среды','06-05','1972-12-15','https://www.un.org/en/observances/environment-day','5 June, World Environment Day']
]
export default function EcologyCalendar({organizations,scope,today,onOpen}) {
  const [dates,setDates]=useState([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [form,setForm]=useState(false)
  const [all,setAll]=useState(false),[seed,setSeed]=useState('')
  const preset=observances.find(o=>o[0]===seed)
  useEffect(()=>{
    let active=true
    api('/ecology-dates').then(rows=>{if(active)setDates(rows)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[])
  const scoped=dates.filter(row=>scope==='all' || row.org_id===scope)
  const due=scoped.filter(row=>!row.material_id && row.suggest_on<=today && today<=(row.end_on||row.event_date))
  async function save(event) {
    event.preventDefault()
    const fields=Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true);setError('')
    try {
      const {org,automatic,cycle,...eventFields}=fields
      const series=cycle.trim()?cycle.trim().split(/\n+/).map(line=>{const [offset,...title]=line.split(/\s+/);return {offset:Number(offset),title:title.join(' ')}}):[]
      await api('/organizations/'+encodeURIComponent(org)+'/ecology','POST',{...eventFields,series,automatic:automatic==='on',id:crypto.randomUUID(),lead:Number(fields.lead)})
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
      {form && <label>Международная дата из справочника<select value={seed} onChange={e=>setSeed(e.target.value)}><option value="">Ввести своё событие</option>
        {observances.map(([name])=><option key={name}>{name}</option>)}</select></label>}
      {form && <label>Шаблон регионального наблюдения<select onChange={e=>setSeed(e.target.value)} value={ecologyPatterns.includes(seed)?seed:''}>
        <option value="">Выбрать</option>{ecologyPatterns.map(v=><option key={v}>{v}</option>)}</select></label>}
      {form && <form key={seed} className="fields" onSubmit={save}>
        <label>Учреждение события<select key={scope} name="org" defaultValue={scope==='all'?organizations[0]?.id:scope}>
          {organizations.filter(o=>scope==='all' || scope===o.id).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <label>Название события<input name="title" defaultValue={preset?.[0]||seed} required maxLength={180}/></label>
        <label>Дата события<input name="date" type="date" defaultValue={preset?today.slice(0,4)+'-'+preset[1]:''} required/></label>
        <label>За сколько дней предложить тему<input name="lead" type="number" min="0" max="365" defaultValue="7" required/></label>
        <label>Ссылка на источник<input name="url" type="url" defaultValue={preset?.[3]} required maxLength={2048}/></label>
        <label>Дата источника<input name="sourceDate" type="date" defaultValue={preset?.[2]} required/></label>
        <label className="wide">Выдержка из источника<textarea name="excerpt" defaultValue={preset?.[4]} required maxLength={4000}/></label>
        <label>Окончание периода<input name="end" type="date"/></label>
        <label>Региональная применимость<input name="region" maxLength={180} defaultValue={preset?'Все регионы':''}/></label>
        <label>Вид события<input name="kind" required maxLength={120} defaultValue={preset?'Международная дата':seed||'Событие организации'}/></label>
        <label>Рекомендуемая рубрика<input name="rubric" required maxLength={120} defaultValue="Экологический календарь"/></label>
        <EcologyIssues mode="form"/>
        <label><input type="checkbox" name="automatic"/> Создать черновик автоматически в период подготовки</label>
        <button className="secondary" disabled={busy}>Сохранить дату</button>
      </form>}
      {(all?scoped:due).length===0 && <small>{all?'В календаре пока нет дат.':'На сегодня предложений по экологическим датам нет.'}</small>}
      {(all?scoped:due).map(row=><article key={row.id} className="grid gap-1">
        <strong>{row.title} · <time>{row.event_date}</time>{row.end_on && ' — '+row.end_on}</strong>
        <p>{[row.event_kind,row.region,row.rubric,row.automatic && 'Автосоздание черновика'].filter(Boolean).join(' · ')}</p>
        <small>{organizations.find(org=>org.id===row.org_id)?.name} · начать подготовку {row.suggest_on}</small>
        <EcologyIssues event={row} onOpen={onOpen}/>
        <a href={row.source_url} target="_blank" rel="noreferrer">Источник события</a>
        <button type="button" className="secondary" disabled={busy} onClick={()=>open(row)}>{row.material_id?'Открыть материал':'Создать черновик по событию'}</button>
      </article>)}
      {error && <small role="alert">{error}</small>}
    </div>
  </details>
}
