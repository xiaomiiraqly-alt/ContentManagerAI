import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms,weekdays} from './calendar'
import {comparableSlots,recommendedSlot} from './audience-response'

const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0')+':00')
const fmt=new Intl.NumberFormat('ru',{maximumFractionDigits:2})

export function AudienceHeatmap({filters}){
  const [result,setResult]=useState(null)
  const query=new URLSearchParams({...filters,view:'response'}).toString()
  const channel=filters.platform
  useEffect(()=>{
    if(channel==='all')return
    let active=true
    api('/analytics/statistics?'+query).then(({cells})=>{if(active)setResult({query,cells})})
      .catch(e=>{if(active)setResult({query,error:e.message})})
    return ()=>{active=false}
  },[query,channel])
  const cells=result?.query===query?result.cells:null
  const grid=new Map(cells?.map(c=>[c.day*24+c.hour,c]))
  const max=Math.max(0,...(cells ?? []).map(c=>c.average ?? 0))
  const ranked=comparableSlots(cells ?? [],filters.age)
  const best=recommendedSlot(cells ?? [],filters.age)
  return <section className="analysis-panel mt-3" aria-labelledby="response-heading">
    <h2 id="response-heading">Отклик аудитории по времени публикации</h2>
    {channel==='all'?<p>Выберите площадку над картой публикаций, чтобы сравнить отклик на её публикации.</p>:
      result?.query!==query?<p role="status">Загружаем реакции…</p>:
      result.error?<p role="alert">{result.error}</p>:<>
        <p>{platforms[channel]} · Среднее число реакций на размещение с известным показателем. День и час относятся к публикации, время московское. Возраст наблюдения задаётся в отчёте выше.</p>
        <div className="heat-scroll" role="region" tabIndex={0} aria-label="Реакции по дню и часу публикации">
          <table className="heat-table response-table"><thead><tr><th scope="col">День</th>{hours.map(hour=><th key={hour} scope="col">{hour.slice(0,2)}</th>)}</tr></thead>
          <tbody>{weekdays.map((day,d)=><tr key={day}><th scope="row">{day}</th>{hours.map((hour,h)=>{
            const cell=grid.get(d*24+h),value=cell?.average
            const label=day+', '+hour+' · '+(value==null?'Нет данных':fmt.format(value)+' реакций в среднем')+
              ' · со счётчиком '+(cell?.measured ?? 0)+' из '+(cell?.placements ?? 0)
            return <td key={hour} title={label} aria-label={label} data-intensity={value>0?Math.ceil(4*value/max):0}>
              {value==null?'—':fmt.format(value)}</td>
          })}</tr>)}</tbody></table>
        </div>
        <p>Прочерк означает отсутствие измерения. Ноль означает, что при измерении реакций не было.</p>
        <p>Показатель доступен для {cells.reduce((n,c)=>n+c.measured,0)} из {cells.reduce((n,c)=>n+c.placements,0)} размещений.</p>
        {ranked.length>0 && <details><summary>Сравнить интервалы с полными показателями ({ranked.length})</summary>
          <table><thead><tr><th>Время МСК</th><th>Материалы</th><th>Размещения</th><th>Реакций в среднем</th></tr></thead>
          <tbody>{ranked.map(c=><tr key={c.day*24+c.hour}><th scope="row">{weekdays[c.day]}, {hours[c.hour]}</th>
            <td>{c.materials}</td><td>{c.measured}</td><td>{fmt.format(c.average)}</td></tr>)}</tbody></table>
        </details>}
        {best?<p><strong>Лучшее время для {platforms[channel]} по среднему числу реакций</strong> · {weekdays[best.day]}, {hours[best.hour]} · {fmt.format(best.average)}</p>:
          <p>Для рекомендации нужны единое окно возраста и два интервала с полными показателями минимум по пяти материалам в каждом. При равном максимуме рекомендация скрыта.</p>}
      </>}
  </section>
}
