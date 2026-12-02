import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

const actionLabels={'feed-drafts':'Исследовать публикации из мониторинга и планировать черновики для проверки','event-drafts':'Создавать черновики из зарегистрированных событий на свободные даты',observe:'Только показать дефицит','schedule-drafts':'Распределить черновики банка по свободным датам'}
const statusLabels={completed:'Завершён',done:'Завершён',skipped:'Пропущен',failed:'Ошибка',paused:'Пауза'}

export function AutonomousPlan({organization,onChanged}){
  return <details><summary>Автономное планирование календаря</summary>
    <PlanSettings key={organization.id} organization={organization} onChanged={onChanged}/>
  </details>
}

function PlanSettings({organization,onChanged}){
  const base='/organizations/'+encodeURIComponent(organization.id)+'/autonomous-plan'
  const [data,setData]=useState(null),[draft,setDraft]=useState(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const serial=useRef(0)
  async function load(){
    const seq=++serial.current
    try{
      const current=await api(base)
      if(seq===serial.current){setData(current);setDraft(current.rule)}
    }catch(error){if(seq===serial.current)setMessage(error.message)}
  }
  useEffect(()=>{load();return ()=>{serial.current++}},[base])
  const dirty=data && JSON.stringify(data.rule)!==JSON.stringify(draft)
  const field=(key,value)=>setDraft(old=>({...old,[key]:value}))
  async function perform(event,run){
    event.preventDefault()
    setBusy(true);setMessage('')
    try{
      if(run){
        await api(base+'/run','POST',{})
        await onChanged()
      }else await api(base,'PUT',draft)
      await load()
      setMessage(run?'Результат проверки записан в журнал':'Правило сохранено')
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <section aria-label="Правило автономного календаря">
    {data && draft && <><form className="fields" onSubmit={e=>perform(e,false)}>
      <fieldset className="wide grid gap-2" disabled={!data.editable||busy}><legend>Правило календаря · {organization.name}</legend>
        <label><input type="checkbox" checked={draft.enabled} onChange={e=>field('enabled',e.target.checked)}/> Проверять календарь по расписанию</label>
        <label>Интервал проверок, часы<input required type="number" min="1" max="168" value={draft.intervalHours} onChange={e=>field('intervalHours',Number(e.target.value))}/></label>
        <label>Горизонт планирования, дни<input required type="number" min="1" max="31" value={draft.horizonDays} onChange={e=>field('horizonDays',Number(e.target.value))}/></label>
        <label>Цель на день, материалов<input required type="number" min="1" max="20" value={draft.dailyTarget} onChange={e=>field('dailyTarget',Number(e.target.value))}/></label>
        <label>Разрешённое действие<select value={draft.action} onChange={e=>field('action',e.target.value)}>
          {Object.entries(actionLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        {data.editable && <button className="secondary" disabled={!dirty}>Сохранить правило</button>}
      </fieldset>
    </form>
    {data.paused && <p>Автоматизация приостановлена.</p>}
    {data.editable && <button className="secondary" disabled={busy||dirty||data.paused||!data.rule.enabled} onClick={e=>perform(e,true)}>Проверить календарь сейчас</button>}
    {data.runs.length>0?<div><h4>Последние проверки</h4>{data.runs.map(run=><details key={run.id}><summary>
      {new Date(run.startedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК · {actionLabels[run.action]} · {statusLabels[run.status]??run.status}</summary>
      {run.reason && <p>{run.reason}</p>}
      <table className="snapshot-table"><thead><tr>{['Дата','Было в плане','Назначено','Осталось до цели'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{run.days.map(day=><tr key={day.date}><th scope="row">{day.date}</th><td>{day.planned}</td><td>{day.assigned}</td><td>{day.remaining}</td></tr>)}</tbody></table>
    </details>)}</div>:<p>Проверок пока нет.</p>}
    </>}
    {dirty && <button className="secondary" disabled={busy} onClick={()=>{setDraft(data.rule);setMessage('Изменения формы сброшены')}}>Сбросить изменения формы</button>}
    <button className="secondary" disabled={busy||dirty} onClick={load}>Обновить журнал</button><p role="status">{message}</p>
  </section>
}
