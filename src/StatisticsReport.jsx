import {AudienceObservations} from './AudienceObservations'
import {AudienceHeatmap} from './AudienceHeatmap'
import {useEffect,useState} from 'react'
import {api} from './Access'
import {organizations,platforms} from './calendar'
import {placementCounters} from './placement-counters'

const dateFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const numberFormat=new Intl.NumberFormat('ru')
const ageLabels={latest:'Любой',day:'От 24 до 48 часов',week:'От 6 до 7 суток'}

function ReportRows({filters}){
  const [page,setPage]=useState(0),[result,setResult]=useState(null)
  const query=new URLSearchParams({...filters,page}).toString()
  useEffect(()=>{
    let active=true
    api('/analytics/statistics?'+query).then(report=>{if(active)setResult({query,report})})
      .catch(error=>{if(active)setResult({query,error:error.message})})
    return ()=>{active=false}
  },[query])
  if(result?.query!==query)return <p role="status">Загружаем показатели…</p>
  if(result.error)return <p role="alert">{result.error}</p>
  const {rows,hasMore}=result.report
  return <>
    {rows.length ? <div className="heat-scroll" tabIndex={0} aria-label="Таблица показателей размещений">
      <table className="snapshot-table">
        <thead><tr><th scope="col">Размещение</th><th scope="col">Снимок, МСК</th>
          {Object.values(placementCounters).map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row=><tr key={[row.id,row.revision,row.channel_id].join('/')}>
          <th scope="row">{row.title}<small>{platforms[row.platform]} · версия {row.revision} · {row.organization_name ?? organizations[row.org_id] ?? row.org_id}</small>
            <small>{dateFormat.format(new Date(row.confirmed_at))} МСК</small></th>
          <td>{row.observed_at ? <>{dateFormat.format(new Date(row.observed_at))}<small>{row.source}</small></>:'Нет снимка'}</td>
          {Object.keys(placementCounters).map(key=><td key={key}>{row.metrics?.[key]==null?'Нет данных':numberFormat.format(row.metrics[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>:<p>За выбранный период размещений нет.</p>}
    {(page>0 || hasMore) && <nav aria-label="Страницы статистики размещений">
      <button type="button" className="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
      <span> Страница {page+1} </span>
      <button type="button" className="secondary" disabled={!hasMore} onClick={()=>setPage(page+1)}>Далее</button>
    </nav>}
  </>
}

function EditorialSummary({filters}){
  const [expanded,setExpanded]=useState(false),[result,setResult]=useState(null)
  const [revision,setRevision]=useState(0)
  const query=new URLSearchParams({...filters,view:'groups'}).toString()
  useEffect(()=>{
    if(!expanded)return
    let active=true
    api('/analytics/statistics?'+query).then(data=>{if(active)setResult({query,...data})})
      .catch(error=>{if(active)setResult({query,error:error.message})})
    return ()=>{active=false}
  },[expanded,query,revision])
  return <details onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary>Редакционная сводка по площадкам и рубрикам</summary>
    {expanded && (result?.query!==query?<p role="status">Загружаем сводку…</p>:result.error?<p role="alert">{result.error}</p>:
      result.groups.length?<div className="heat-scroll"><table className="snapshot-table">
        <caption>С показателями — размещения, где известен хотя бы один показатель</caption>
        <thead><tr>{['Группа','Название','Материалы','Размещения','С показателями'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{result.groups.map(([dimension,label,...counts])=><tr key={dimension+'/'+label}><td>{dimension}</td><th scope="row">{label}</th>
          {counts.map((count,i)=><td key={i}>{numberFormat.format(count)}</td>)}</tr>)}</tbody>
      </table></div>:<p>За выбранный период размещений нет.</p>)}
    {expanded && result?.query===query && result.audience && <AudienceObservations key={query} rows={result.audience} filters={filters} onSaved={()=>setRevision(value=>value+1)}/>}
    {expanded && result?.query===query && result.findings && <section aria-label="Проблемы и рекомендации">
      <h3>Проблемы и рекомендации на следующий период</h3>
      {result.findings.length?<dl>{result.findings.map(([issue,action])=><div key={issue}><dt>{issue}</dt><dd>{action}</dd></div>)}</dl>:
        <p>По проверенным показателям замечаний нет.</p>}
    </section>}
    {expanded && result?.query===query && result.events && <section aria-label="Освещённые мероприятия">
      <h3>Освещённые мероприятия</h3>
      {result.events.length?<ul>{result.events.map(event=><li key={event.key}>
        <strong>{event.title}</strong> · {event.date?<time dateTime={event.date}>{event.date.split('-').reverse().join('.')}</time>:'Дата не указана'}
        <ul>{event.materials.map((material,index)=><li key={index}>{material.title} · {material.organization} · {material.platforms.join(', ')}</li>)}</ul>
      </li>)}</ul>:<p>Среди подтверждённых публикаций за период нет материалов, связанных с событием.</p>}
    </section>}
    {expanded && result?.query===query && result.plan && <section aria-label="Исполнение контент-плана">
      <h3>Исполнение контент-плана</h3>
      <p>Одна запись плана — материал на одной площадке. Учитывается подтверждение версии с той же плановой датой.</p>
      <dl>{result.plan.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>}
    {expanded && result?.query===query && result.leaders && <section aria-label="Сравнение по реакциям">
      <h3>Публикации с наибольшим числом реакций</h3>
      <dl>{result.leaders.map(([label,value],index)=><div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>}
  </details>
}

export function StatisticsReport({range,organization,organizationLabel,channel}){
  const [age,setAge]=useState('latest')
  const filters={...range,organization,platform:channel,age}
  return <><section className="analysis-panel mt-3" aria-labelledby="snapshot-heading">
    <div className="analysis-panel-heading"><div><h2 id="snapshot-heading">Показатели размещений</h2>
      <p>Последнее наблюдение до конца периода для каждой публикации. Возраст ручного размещения отсчитывается от подтверждения.</p></div>
      <label className="analysis-control">Возраст публикации при наблюдении<select value={age} onChange={e=>setAge(e.target.value)}>
        {Object.entries(ageLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label></div>
    <div className="report-downloads" role="group" aria-labelledby="report-scope">
      <p id="report-scope"><strong>Выгрузка за период</strong> {range.start.split('-').reverse().join('.')} — {range.end.split('-').reverse().join('.')} · {organizationLabel} · {platforms[channel] ?? 'Все площадки'}{age!=='latest' && ' · Возраст публикации '+ageLabels[age].toLowerCase()}</p>
      <div className="flex flex-wrap gap-2">{['csv','xlsx','docx','pdf'].map(format=>
      <a key={format} className="secondary" download href={'/api/analytics/statistics?'+new URLSearchParams({...filters,view:format})}>Скачать {format.toUpperCase()}</a>
    )}<a className="secondary" download href={'/api/analytics/statistics?'+new URLSearchParams({...filters,view:'summary-csv'})}>Сводка в CSV</a></div></div>
    <EditorialSummary filters={filters}/>
    <ReportRows key={JSON.stringify(filters)} filters={filters}/>
  </section>
    <AudienceHeatmap filters={filters}/>
  </>
}
