import {useState} from 'react'
import {placementCounters} from './placement-counters'
export function ObservationSeries({history}){
  const [field,setField]=useState('views')
  const rows=history.filter(s=>s.metrics?.[field]!=null).slice().reverse()
  if(history.length<2)return null
  const start=Date.parse(rows[0]?.observedAt),span=Math.max(1,Date.parse(rows.at(-1)?.observedAt)-start)
  const values=rows.map(s=>s.metrics[field]),min=Math.min(...values),range=Math.max(1,Math.max(...values)-min)
  return <details><summary>Динамика показателя публикации</summary><label>Показатель<select value={field} onChange={e=>setField(e.target.value)}>{Object.entries(placementCounters).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
    {rows.length>1?<><svg role="img" aria-label={placementCounters[field]+' по датам наблюдений'} viewBox="0 0 300 80"><polyline fill="none" stroke="currentColor" strokeWidth="2"
      points={rows.map(s=>[2+296*(Date.parse(s.observedAt)-start)/span,78-75*(s.metrics[field]-min)/range].join(',')).join(' ')}/></svg>
      <ol>{rows.map(s=><li key={s.observedAt+s.source+s.origin}>{new Date(s.observedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК · {s.metrics[field]} · {s.source}</li>)}</ol></>:<p>Для сравнения нужны два измерения выбранного показателя.</p>}
  </details>
}
