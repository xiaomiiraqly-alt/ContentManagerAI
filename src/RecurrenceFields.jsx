import {useState} from 'react'
import {todayKey} from './calendar'

const days=['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье']
const months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']
const labels={week:'Каждую неделю',month:'Каждый месяц',daily:'Ежедневно',weekdays:'По дням недели',interval:'Через интервал',yearly:'Каждый год',dates:'В выбранные даты'}
function kindOf(rule) {
  return rule.recurrence && rule.recurrence.kind!=='standard'?rule.recurrence.kind:rule.month_day!=null?'month':'week'
}
export function scheduleLabel(rule) {
  const kind=kindOf(rule),r=rule.recurrence
  const label=kind==='week'?days[rule.weekday-1]:kind==='month'?'Ежемесячно, '+rule.month_day+' числа':
    kind==='weekdays'?r.days.map(d=>days[d-1]).join(', '):kind==='interval'?'Интервал в днях: '+r.every:
    kind==='yearly'?'Ежегодно, '+r.anchor.slice(5).split('-').reverse().join('.'):labels[kind]
  return label+(r?.months?' · '+r.months.map(m=>months[m-1]).join(', '):'')
}
export default function RecurrenceFields({draft,setDraft}) {
  const [date,setDate]=useState('')
  const [skip,setSkip]=useState('')
  const excluded=draft.recurrence?.excluded_dates || []
  const kind=kindOf(draft),r=draft.recurrence || {kind:'standard'}
  const change=patch=>setDraft({...draft,...patch})
  const edit=patch=>change({recurrence:{...r,...patch}})
  function choose(kind) {
    const next={kind:['week','month'].includes(kind)?'standard':kind}
    if(r.months)next.months=r.months
    if(excluded.length)next.excluded_dates=excluded
    if(kind==='weekdays')next.days=[draft.weekday]
    if(['interval','yearly'].includes(kind))next.anchor=draft.starts_on || todayKey()
    if(kind==='interval')next.every=2
    if(kind==='dates')next.dates=[]
    change({month_day:kind==='month'?1:null,recurrence:next})
  }
  function toggle(values,value) {
    return values.includes(value)?values.filter(v=>v!==value):[...values,value].sort((a,b)=>a-b)
  }
  return <>
    <label>Повторение<select value={kind} onChange={e=>choose(e.target.value)}>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
    {kind==='week' && <label>День недели<select aria-label="День недели" value={draft.weekday} onChange={e=>change({weekday:Number(e.target.value)})}>{days.map((day,i)=><option key={day} value={i+1}>{day}</option>)}</select></label>}
    {kind==='month' && <label>Число месяца<input type="number" min="1" max="31" required value={draft.month_day || ''} onChange={e=>change({month_day:e.target.value===''?'':Number(e.target.value)})}/><small>В коротком месяце — последний день.</small></label>}
    {kind==='weekdays' && <fieldset><legend>Дни выпуска</legend>{days.map((d,i)=><label key={d}><input type="checkbox" checked={r.days.includes(i+1)} onChange={()=>edit({days:toggle(r.days,i+1)})}/>{d}</label>)}</fieldset>}
    {kind==='interval' && <label>Интервал в днях<input type="number" min="1" max="3660" required value={r.every || ''} onChange={e=>edit({every:Number(e.target.value)})}/></label>}
    {['interval','yearly'].includes(kind) && <label>{kind==='yearly'?'Дата годовщины':'Дата первого выпуска'}<input type="date" required value={r.anchor} onChange={e=>edit({anchor:e.target.value})}/></label>}
    {kind==='dates' && <fieldset><legend>Даты выпусков</legend>
      <input type="date" aria-label="Дата дополнительного выпуска" value={date} onChange={e=>setDate(e.target.value)}/>
      <button type="button" disabled={!date || r.dates.includes(date) || r.dates.length>=366} onClick={()=>{edit({dates:[...r.dates,date].sort()});setDate('')}}>Добавить дату</button>
      {r.dates.map(day=><div key={day}>{day} <button type="button" aria-label={'Убрать дату '+day} onClick={()=>edit({dates:r.dates.filter(v=>v!==day)})}>Убрать</button></div>)}
    </fieldset>}
    <details><summary>Исключения для отдельных дат{excluded.length?' · '+excluded.length:''}</summary>
      <label>Дата пропуска<input type="date" value={skip} onChange={e=>setSkip(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={!skip || excluded.includes(skip) || excluded.length>=366}
        onClick={()=>{edit({excluded_dates:[...excluded,skip].sort()});setSkip('')}}>Пропустить выпуск</button>
      {excluded.map(day=><div key={day}><time dateTime={day}>{day}</time>{' '}
        <button type="button" aria-label={'Вернуть дату '+day} onClick={()=>edit({excluded_dates:excluded.filter(v=>v!==day)})}>Вернуть дату</button>
      </div>)}
      <small>Исключения действуют при планировании новых выпусков. Уже созданные карточки остаются в календаре.</small>
    </details>
    <details><summary>Месяцы действия</summary>
      {months.map((m,i)=><label key={m}><input type="checkbox" checked={!r.months || r.months.includes(i+1)} onChange={()=>{
        const chosen=toggle(r.months || months.map((_,n)=>n+1),i+1)
        edit({months:chosen.length===12?undefined:chosen})
      }}/>{m}</label>)}
    </details>
  </>
}
