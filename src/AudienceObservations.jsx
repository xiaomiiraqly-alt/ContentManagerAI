import {useState} from 'react'
import {api} from './Access'
import {organizations,platforms,todayKey} from './calendar'

function seriesPoints(series){
  const first=Date.parse(series[0].day),span=Math.max(1,Date.parse(series.at(-1).day)-first)
  const values=series.map(s=>s.value),low=Math.min(...values),range=Math.max(1,Math.max(...values)-low)
  return series.map(s=>[2+296*(Date.parse(s.day)-first)/span,72-70*(s.value-low)/range].join(',')).join(' ')
}

function channelLabel(row){
  return (row.organization_name ?? organizations[row.org_id]??row.org_id)+' · '+(platforms[row.platform]??row.platform)
}

export function AudienceObservations({rows,filters,onSaved}){
  const writable=rows.filter(row=>row.editable)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  async function save(event){
    event.preventDefault()
    const data=Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    try{
      const result=await api('/analytics/audience','POST',{...data,subscribers:Number(data.subscribers)})
      setMessage(result.added?'Наблюдение сохранено':'Такое наблюдение уже сохранено')
      onSaved()
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <section aria-label="Динамика аудитории"><h3>Динамика аудитории</h3>
    <p>Число подписчиков по первому и последнему наблюдениям внутри периода.</p>
    <dl>{rows.map(row=><div key={row.id}><dt>{channelLabel(row)}</dt><dd>
      {row.first_day?<>{row.first_day} — {row.first_count} ({row.first_source}) · {row.first_day!==row.last_day?
        <>{row.last_day} — {row.last_count} ({row.last_source}) · Изменение: {row.last_count-row.first_count}</>:'Для сравнения нужен второй замер'}</>:'Нет наблюдений'}
    </dd>{row.series?.length>0 && <dd><details><summary>Все замеры за период</summary><table><thead><tr><th>Дата</th><th>Подписчики</th><th>Изменение с предыдущего замера</th><th>Источник</th></tr></thead><tbody>
      {row.series.map((s,i)=><tr key={s.day}><td>{s.day}</td><td>{s.value}</td><td>{i?s.value-row.series[i-1].value:'—'}</td><td>{s.source}</td></tr>)}</tbody></table>
      <svg viewBox="0 0 300 75" role="img" aria-label="Изменение числа подписчиков по датам"><polyline fill="none" stroke="currentColor" strokeWidth="2" points={seriesPoints(row.series)}/></svg>
    </details></dd>}</div>)}</dl>
    {writable.length>0 && <details><summary>Записать число подписчиков</summary>
      <form className="grid gap-2" onSubmit={save}><label>Канал наблюдения<select required name="channel">{writable.map(row=><option key={row.id} value={row.id}>{channelLabel(row)}</option>)}</select></label>
        <label>Дата наблюдения (МСК)<input type="date" name="date" required min={filters.start} max={filters.end<todayKey()?filters.end:todayKey()}/></label>
        <label>Число подписчиков<input type="number" name="subscribers" min="0" max="2147483647" required/></label>
        <label>Источник наблюдения<input name="source" maxLength={200} required/></label>
        <button className="secondary" disabled={busy}>Сохранить наблюдение</button><span role="status">{message}</span>
      </form></details>}
  </section>
}
