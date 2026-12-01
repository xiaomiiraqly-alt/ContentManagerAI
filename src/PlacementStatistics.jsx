import {ObservationSeries} from './ObservationSeries'
import {StatisticsImport} from './StatisticsImport'
import {useState} from 'react'
import {api} from './Access'
import {moscowMinute,platforms,todayKey} from './calendar'
import {placementCounters} from './placement-counters'

const fields=Object.entries(placementCounters)
const time=value=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
const format=new Intl.NumberFormat('ru')

function ChannelStatistics({row,path,reload}){
  const [form,setForm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  function start(){
    const now=new Date()
    setForm({source:'',at:todayKey(now)+'T'+moscowMinute(now),values:{}})
    setError('')
  }
  async function save(){
    setBusy(true);setError('')
    try{
      const metrics=Object.fromEntries(fields.map(([key])=>[key,form.values[key]?Number(form.values[key]):null]))
      if(Object.values(metrics).some(v=>v!==null && (!Number.isSafeInteger(v) || v<0)))throw new Error('Введите целые неотрицательные значения')
      await api(path,'POST',{channel:row.channel_id,revision:row.revision,source:form.source,
        observedAt:new Date(form.at+':00+03:00').toISOString(),metrics})
      await reload()
      setForm(null)
    }catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <section className="my-3 grid gap-2" aria-label={'Статистика '+platforms[row.platform]+' · версия '+row.revision}>
    <strong>{platforms[row.platform]} · версия {row.revision}</strong>
    <ObservationSeries history={row.history}/>
    {row.poll && <p>Проверка {platforms[row.platform]} · {time(row.poll.at)} МСК · {row.poll.available?'Запись доступна':'Данные получить не удалось'}</p>}
    {!row.history.length && <p>Показатели пока не записаны.</p>}
    {row.history.map((s,i)=><details key={s.observedAt+' '+s.source+' '+s.origin} open={i===0}>
      <summary>{time(s.observedAt)} МСК · {s.source}</summary>
      <dl className="grid grid-cols-2 gap-1">{fields.map(([key,label])=><div key={key}>
        <dt>{label}</dt><dd>{s.metrics[key]==null?'Нет данных':format.format(s.metrics[key])}</dd>
      </div>)}</dl>
      <small>{s.origin==='api'?'Автоматический сбор':'Записал(а) '+s.author} · {time(s.recordedAt)} МСК</small>
    </details>)}
    {row.editable && (form ? <>
      <label>Источник данных<input value={form.source} maxLength={200} onChange={e=>setForm({...form,source:e.target.value})}/></label>
      <label>Время наблюдения (МСК)<input type="datetime-local" value={form.at} onChange={e=>setForm({...form,at:e.target.value})}/></label>
      <p>Если площадка не показывает счётчик, оставьте поле пустым.</p>
      {fields.map(([key,label])=><label key={key}>{label}<input type="number" min="0" step="1" value={form.values[key] ?? ''}
        onChange={e=>setForm({...form,values:{...form.values,[key]:e.target.value}})}/></label>)}
      <button type="button" className="secondary" disabled={busy || !form.source.trim() || !form.at} onClick={save}>Сохранить показатели</button>
      <button type="button" disabled={busy} onClick={()=>setForm(null)}>Отмена</button>
    </>:<button type="button" className="secondary" onClick={start}>Добавить показатели</button>)}
    {row.editable && <StatisticsImport row={row} path={path} reload={reload}/>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export function PlacementStatistics({post}){
  const path='/posts/'+post.id+'/statistics'
  const [rows,setRows]=useState(null),[error,setError]=useState('')
  async function reload(){
    setError('')
    try{setRows(await api(path))}
    catch(e){setError(e.message);throw e}
  }
  return <details onToggle={e=>{if(e.target===e.currentTarget && e.currentTarget.open)reload().catch(()=>{})}}>
    <summary>Статистика размещений</summary>
    {rows?.map(row=><ChannelStatistics key={row.revision+'-'+row.channel_id} row={row} path={path} reload={reload}/>)}
    {rows?.length===0 && <p>Подтверждённых размещений пока нет.</p>}
    {error && <p role="alert">{error}</p>}
  </details>
}
