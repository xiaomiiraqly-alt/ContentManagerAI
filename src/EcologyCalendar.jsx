import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useRef,useState} from 'react'
import {ecologyPatterns,nextObservance,observances} from './ecology-catalog'
import {EcologyIssues} from './EcologyIssues'
import {api} from './Access'

const dateLabel=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
const readable=day=>dateLabel.format(new Date(day+'T00:00:00Z'))
const modes=[['upcoming','Ближайшие даты'],['saved','Даты организаций'],['due','Пора готовить']]

function EventForm({organizations,scope,today,initialSeed,onCancel,onSaved}){
  const [seed,setSeed]=useState(initialSeed),[org,setOrg]=useState(scope==='all'?organizations[0]?.id:scope)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const heading=useRef(null),[id]=useState(()=>crypto.randomUUID())
  const preset=observances.find(item=>item[0]===seed)
  const pattern=ecologyPatterns.find(item=>item[0]===seed)
  useEffect(()=>{heading.current?.focus()},[])
  async function save(event){
    event.preventDefault()
    if(busy)return
    const {automatic,cycle,...fields}=Object.fromEntries(new FormData(event.currentTarget))
    const series=cycle.trim()?cycle.trim().split(/\n+/).map(line=>{
      const [offset,...title]=line.trim().split(/\s+/)
      return {offset:Number(offset),title:title.join(' ')}
    }):[]
    setBusy(true);setError('')
    try{
      await api('/organizations/'+encodeURIComponent(org)+'/ecology','POST',{...fields,id,series,automatic:automatic==='on',lead:Number(fields.lead)})
      onSaved(fields.title)
    }catch(e){setError(e.message);setBusy(false)}
  }
  return <section className="eco-form">
    <h2 ref={heading} tabIndex={-1}>Добавить дату организации</h2>
    <label>Событие из справочника<select value={seed} disabled={busy} onChange={e=>setSeed(e.target.value)}>
      <option value="">Своё событие</option>
      <optgroup label="Ежегодные даты">{observances.map(([title])=><option key={title}>{title}</option>)}</optgroup>
      <optgroup label="События с региональной датой">{ecologyPatterns.map(([title])=><option key={title}>{title}</option>)}</optgroup>
    </select></label>
    <form key={seed} onSubmit={save}><fieldset className="fields" disabled={busy}>
      <label>Организация события<select value={org} onChange={e=>setOrg(e.target.value)}>
        {organizations.filter(item=>scope==='all'||item.id===scope).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Название события<input name="title" defaultValue={seed} required maxLength={180}/></label>
      <label>Дата события<input name="date" type="date" defaultValue={preset?nextObservance(preset[1],today):''} required/></label>
      <label>Начать подготовку за столько дней<input name="lead" type="number" min="0" max="365" defaultValue="7" required/></label>
      <label>Ссылка на источник<input name="url" type="url" defaultValue={preset?.[3]||pattern?.[3]} required maxLength={2048}/></label>
      <label>Дата источника<input name="sourceDate" type="date" defaultValue={preset?.[2]||pattern?.[6]} required/></label>
      <label className="wide">Выдержка из источника<textarea name="excerpt" defaultValue={preset?.[4]||pattern?.[4]} required maxLength={4000}/></label>
      <label>Окончание периода<input name="end" type="date"/></label>
      <label>Регион<input name="region" maxLength={180} defaultValue={preset?.[6]||pattern?.[5]||''}/></label>
      <label>Вид события<input name="kind" required maxLength={120} defaultValue={preset?.[5]||pattern?.[1]||'Событие организации'}/></label>
      <label>Рубрика<input name="rubric" required maxLength={120} defaultValue={preset?.[7]||pattern?.[2]||'Экологический календарь'}/></label>
      <details className="wide"><summary>Серия публикаций и автоподготовка</summary><EcologyIssues mode="form"/>
        {organizations.some(item=>item.id===org && item.role==='admin') && <label><input type="checkbox" name="automatic"/> Создать черновик автоматически в период подготовки</label>}
      </details>
      {error && <p className="wide" role="alert">{error}</p>}
      <div className="wide eco-actions"><button type="submit" className="primary">{busy?'Сохраняем…':'Сохранить дату'}</button>
        <button type="button" className="secondary" onClick={onCancel}>Отмена</button></div>
    </fieldset></form>
  </section>
}

export default function EcologyCalendar({organizations,scope,today,onOpen}){
  const [dates,setDates]=useState(null),[revision,refresh]=useState(0)
  const [loadError,setLoadError]=useState(''),[notice,setNotice]=useState(''),[actionError,setActionError]=useState('')
  const [opening,setOpening]=useState(''),[form,setForm]=useState(null),[mode,setMode]=useState('upcoming')
  const opener=useRef(null),addButton=useRef(null)
  useEffect(()=>{
    let live=true
    setLoadError('')
    api('/ecology-dates').then(rows=>{if(live)setDates(rows)}).catch(e=>{if(live)setLoadError(e.message)})
    return ()=>{live=false}
  },[revision])
  const scoped=(dates??[]).filter(row=>scope==='all'||scope===row.org_id)
  const upcoming=scoped.filter(row=>(row.end_on||row.event_date)>=today)
  const due=upcoming.filter(row=>!row.material_id && row.suggest_on<=today)
  const suggestions=observances.map(([title,day,,source_url,,event_kind])=>({title,event_date:nextObservance(day,today),source_url,event_kind}))
    .filter(row=>!upcoming.some(saved=>saved.title===row.title && saved.event_date===row.event_date))
  const rows=(mode==='due'?due:mode==='saved'?scoped:[...upcoming,...suggestions])
    .slice().sort((a,b)=>a.event_date.localeCompare(b.event_date)||a.title.localeCompare(b.title,'ru'))
  function start(seed,element){opener.current=element;setNotice('');setActionError('');setForm(seed)}
  function close(){setForm(null);requestAnimationFrame(()=>(opener.current?.isConnected?opener.current:addButton.current)?.focus())}
  async function open(row){
    if(row.material_id)return
    setOpening(row.id);setActionError('')
    try{
      const {id}=await api('/ecology-dates/'+row.id+'/draft','POST',{})
      setDates(items=>items.map(item=>item.id===row.id?{...item,material_id:id}:item))
      await onOpen(id)
    }catch(e){setActionError(e.message)}finally{setOpening('')}
  }
  return <div className="eco-calendar">
    {form!==null?<EventForm key={scope} organizations={organizations} scope={scope} today={today} initialSeed={form} onCancel={close}
      onSaved={title=>{close();setMode('saved');setNotice('Дата добавлена · '+title);refresh(n=>n+1)}}/>:<>
      <div className="eco-actions"><div className="eco-modes" role="group" aria-label="Показать события">
        {modes.map(([value,label])=><button key={value} type="button" aria-pressed={mode===value} onClick={()=>setMode(value)}>{label}</button>)}</div>
        <button ref={addButton} type="button" className="primary" onClick={e=>start('',e.currentTarget)}>Добавить дату</button></div>
      {notice && <p role="status">{notice}</p>}
      {loadError?<p role="alert">Не удалось загрузить даты организаций. {loadError} <button type="button" className="secondary" onClick={()=>refresh(n=>n+1)}>Повторить</button></p>:
        dates===null && <p role="status">Загружаем даты организаций…</p>}
      {actionError && <p role="alert">{actionError}</p>}
      {!rows.length && dates!==null && !loadError && <p className="eco-empty">{mode==='due'?'Пока нет событий, для которых пора начинать подготовку.':'У организации пока нет сохранённых дат.'}</p>}
      <ul className="eco-list">{rows.map(row=><li key={row.id||row.title}>
        <article className="eco-event">
          <div className="eco-date"><time dateTime={row.event_date}>{readable(row.event_date)}</time>{row.end_on && row.end_on!==row.event_date && <> — <time dateTime={row.end_on}>{readable(row.end_on)}</time></>}</div>
          <div className="eco-info"><h2>{row.title}</h2><p>{row.id?organizations.find(org=>org.id===row.org_id)?.name:'Ежегодная дата'} · {row.event_kind}</p>
            {row.id && <p>Начало подготовки {readable(row.suggest_on)}{row.automatic?' · Автоподготовка включена':''}</p>}
            <a href={row.source_url} target="_blank" rel="noreferrer">Источник даты</a>
            {row.id && <EcologyIssues event={row} onOpen={onOpen}/>}
          </div>
          {row.material_id?<OpenMaterialButton className="secondary" disabled={!!opening} id={row.material_id} onOpen={onOpen}>Открыть материал</OpenMaterialButton>:
            row.id?<button type="button" className="secondary" disabled={!!opening} onClick={()=>open(row)}>{opening===row.id?'Создаём…':'Создать черновик'}</button>:
            <button type="button" className="secondary" onClick={e=>start(row.title,e.currentTarget)}>Запланировать</button>}
        </article>
      </li>)}</ul>
    </>}
  </div>
}
