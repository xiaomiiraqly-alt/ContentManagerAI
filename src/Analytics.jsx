import {StatisticsReport} from './StatisticsReport'
import { useEffect, useState } from 'react'
import { CalendarClock, CircleCheck, Flame, Trophy, TriangleAlert } from 'lucide-react'
import { monthRange, reportRange, publicationStreaks, summarizePosts } from './analytics.js'
import { moscowMinute, platforms, todayKey, weekdays } from './calendar'
import { api } from './Access'
import './analytics.css'

const channelColors = {
  telegram: '#376cca', vk: '#2184a2', max: '#8255b8', instagram: '#ad4f7c',
  youtube: '#bb5350', tiktok: '#288775',
}
const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0') + ':00')
const dayWords = new Intl.PluralRules('ru')
const countDays = (count) => count + ' ' + { one: 'день', few: 'дня', many: 'дней' }[dayWords.select(count)]
const formatNumber = new Intl.NumberFormat('ru')

function Metric({ label, value, icon: Icon, kind }) {
  return <div className="analytics-metric">
    <span className={`metric-icon ${kind}`}><Icon size={17} aria-hidden="true" /></span>
    <div><dt>{label}</dt><dd>{formatNumber.format(value)}</dd></div>
  </div>
}

function PlatformChart({ entries }) {
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  let start = 0
  const stops = entries.map(([channel, count]) => {
    const end = start + 360 * count / total
    const stop = `${channelColors[channel]} ${start}deg ${end}deg`
    start = end
    return stop
  })
  const pieBackground = entries.length === 1 ? channelColors[entries[0][0]] : `conic-gradient(${stops.join(', ')})`
  return <section className="analysis-panel" aria-labelledby="channel-heading">
    <h2 id="channel-heading">Посты по площадкам</h2>
    <p>Пост с несколькими площадками учитывается в каждой.</p>
    {total ? <div className="pie-layout">
      <div className="analytics-pie" aria-hidden="true" style={{ background: pieBackground }} />
      <ul className="chart-legend" aria-label="Количество постов по площадкам">
        {entries.map(([key, count]) => <li key={key}>
          <i style={{ background: channelColors[key] }} aria-hidden="true" />
          <span>{platforms[key]}</span><strong>{formatNumber.format(count)}</strong>
        </li>)}
      </ul>
    </div> : <p className="analysis-empty">За этот период нет постов с площадками.</p>}
  </section>
}

function RubricChart({ entries }) {
  const maximum = entries[0]?.[1]
  return <section className="analysis-panel" aria-labelledby="rubric-heading">
    <h2 id="rubric-heading">Посты по рубрикам</h2>
    <p>Каждый пост учитывается один раз.</p>
    {maximum ? <ul className="analytics-bars">
      {entries.map(([label, count]) => <li key={label}>
        <span className="bar-label">{label}</span>
        <span className="bar-track" aria-hidden="true"><i style={{ width: `${100 * count / maximum}%` }} /></span>
        <strong>{formatNumber.format(count)}</strong>
      </li>)}
    </ul> : <p className="analysis-empty">За этот период нет постов.</p>}
  </section>
}

function Heatmap({ range, organization, channel, setChannel, scope }) {
  const [result,setResult]=useState(null)
  const query=new URLSearchParams({...range,organization,platform:scope.platform??channel,channel:scope.channel??'',rubric:scope.rubric??'',format:scope.format??'',view:'report'}).toString()
  useEffect(()=>{
    let active=true
    api('/analytics/placements?'+query).then(report=>{
      if(active) setResult({query,report})
    }).catch(error=>{if(active) setResult({query,error:error.message})})
    return ()=>{active=false}
  },[query])
  const cells=Array.from({length:7},()=>Array(24).fill(0))
  for(const row of result?.report?.cells ?? [])cells[row.day][row.hour]+=row.count
  const maximum=Math.max(...cells.flat())
  const total=result?.report?.placements ?? 0
  const peaks=maximum?cells.flatMap((row,day)=>row.flatMap((count,hour)=>count===maximum?[{day,hour}]:[])):[]
  const grouped = new Map()
  for (const { day, hour } of peaks) grouped.set(hour, [...(grouped.get(hour) ?? []), weekdays[day]])
  const peakSlots = [...grouped].sort(([a], [b]) => a - b)
  const peakLabel = peakSlots.slice(0, 3).map(([hour, days]) => `${days.join(', ')} в ${hours[hour]}`).join(' · ')
  return <section className="analysis-panel heat-panel" aria-labelledby="heat-heading">
    <div className="analysis-panel-heading">
      <div><h2 id="heat-heading">Тепловая карта публикаций</h2><p>По времени публикации, МСК. Если оно не указано при ручном размещении, используется время подтверждения.</p></div>
      <label className="analysis-control">Площадка
        <select value={channel} onChange={(event) => setChannel(event.target.value)}>
          <option value="all">Все площадки</option>
          {Object.entries(platforms).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
      </label>
    </div>
    {result?.query!==query ? <p role="status">Загружаем статистику…</p> : result.error ? <p role="alert">{result.error}</p> : <>
    <dl className="placement-counts" aria-label="Подтверждённые публикации за период">
      <div><dt>Материалы</dt><dd>{formatNumber.format(result.report.materials)}</dd></div>
      <div><dt>Согласованные версии</dt><dd>{formatNumber.format(result.report.revisions)}</dd></div>
      <div><dt>Размещения в каналах</dt><dd>{formatNumber.format(total)}</dd></div>
    </dl>
    {total>0 && <div className="heat-scroll" role="region" tabIndex={0} aria-label="Тепловая карта по дням недели и часам">
      <table className="heat-table">
        <thead><tr><th scope="col">День</th>
          {hours.map(hour => <th key={hour} scope="col">{hour.slice(0, 2)}</th>)}
        </tr></thead>
        <tbody>{cells.map((row, day) => <tr key={weekdays[day]}>
          <th scope="row">{weekdays[day]}</th>
          {row.map((count, hour) => {
            const intensity = count ? Math.ceil(count / maximum * 4) : 0
            const label = `${weekdays[day]}, ${hours[hour]} — ${count}`
            return <td key={hour} title={label} data-intensity={intensity}><span className={count ? undefined : 'sr-only'}>{count}</span></td>
          })}
        </tr>)}</tbody>
      </table>
    </div>}
    {total>0 && <div className="heat-legend"><span>0 размещений</span>{[0, 1, 2, 3, 4].map((level) => <i key={level} data-intensity={level} aria-hidden="true" />)}<span>{maximum}</span></div>}
    <div className="heat-insight">
      {result.report.materials>=5 && maximum>1 ? <><strong>Чаще всего публиковали</strong>
        <span>{peakLabel}{peakSlots.length > 3 ? ` · и ещё ${peakSlots.length - 3}` : ''}</span>
        <small>По числу подтверждённых размещений. Для оценки эффективности нужны охваты или реакции.</small></>
        : total ? <span>Для вывода о частоте нужны минимум 5 материалов и повторение дня недели и часа публикации.</span>
        : <span>За этот период подтверждённых размещений на выбранной площадке нет.</span>}

    </div>
    </>}
  </section>
}

export default function Analytics({ posts, organization, organizationLabel }) {
  const [now,setNow]=useState(()=>new Date())
  useEffect(()=>{
    const timer=setInterval(()=>setNow(new Date()),1000*15)
    return ()=>clearInterval(timer)
  },[])
  const today=todayKey(now)
  const [channel,setChannel]=useState('all')
  const [preset, setPreset] = useState('month')
  const [customRange, setRange] = useState(() => monthRange(today))
  const range = preset === 'custom' ? customRange : reportRange(today,preset)
  const [includeExamples, setIncludeExamples] = useState(false)
  const hasExamples = posts.some(({ id }) => id.startsWith('example-'))
  const [scope,setScope]=useState({})
  const effectivePlatform=scope.platform??channel
  const source=(includeExamples?posts:posts.filter(({id})=>!id.startsWith('example-'))).filter(post=>
    (!scope.organization || post.organization===scope.organization) && (!scope.rubric || post.tag===scope.rubric) &&
    (!scope.format || post.format===scope.format) && (effectivePlatform==='all' || (post.platforms??[post.platform]).includes(effectivePlatform)))
    .map(post=>effectivePlatform==='all'?post:{...post,platforms:[effectivePlatform]})
  const dateErrors = {}
  if (!range.start) dateErrors.start = 'Укажите дату начала периода.'
  if (!range.end) dateErrors.end = 'Укажите дату окончания периода.'
  else if (range.start > range.end) dateErrors.end = 'Дата окончания должна быть не раньше даты начала.'
  const summary = dateErrors.start || dateErrors.end ? null : summarizePosts(source, range, today,moscowMinute(now))
  const streaks = publicationStreaks(source, today, moscowMinute(now))

  function setPeriod(value) {
    setPreset(value)
    if (value === 'custom') setRange(range)
  }

  return <main className="shell page analytics-page">
    <div className="page-heading"><h1>Аналитика</h1><p>{organizationLabel}</p></div>
    <div className="analysis-filters">
      <label className="analysis-control">Период<select aria-label="Период" value={preset} onChange={(event) => setPeriod(event.target.value)}>
        <option value="week">Эта неделя</option><option value="quarter">Этот квартал</option><option value="year">Этот год</option><option value="month">Этот месяц</option><option value="previous">Прошлый месяц</option><option value="custom">Произвольный период</option>
      </select></label>
      {[['start', 'С'], ['end', 'По']].map(([key, label]) => <label key={key} className="analysis-control">{label}
        <input type="date" value={range[key]} aria-invalid={Boolean(dateErrors[key])}
          aria-describedby={dateErrors[key] ? 'analytics-date-error-'+key : undefined}
          onChange={(event) => { setPreset('custom'); setRange({ ...range, [key]: event.target.value }) }} />
      </label>)}
      {hasExamples && <label className="analysis-demo"><input type="checkbox" checked={includeExamples} onChange={(event) => setIncludeExamples(event.target.checked)} />Включить примеры</label>}
    </div>
    {Object.entries(dateErrors).map(([key,message])=><p key={key} id={'analytics-date-error-'+key} className="analysis-error" role="alert">{message}</p>)}
    {summary && <>
      <h2 className="calendar-summary-heading" id="calendar-summary">По данным календаря</h2>
      <dl className="analytics-metrics" aria-labelledby="calendar-summary">
        <Metric label="Запланировано" value={summary.statuses.planned} icon={CalendarClock} kind="planned" />
        <Metric label="Опубликовано" value={summary.statuses.published} icon={CircleCheck} kind="published" />
        <Metric label="Пропущено" value={summary.statuses.missed} icon={TriangleAlert} kind="missed" />
      </dl>
      <p className="metric-note">Пост попадает в пропущенные после назначенной минуты публикации по Москве. Если время не указано, срок истекает в конце дня.</p>
      <div className="analysis-charts"><PlatformChart entries={summary.channels} /><RubricChart entries={summary.rubrics} /></div>
      <Heatmap range={range} organization={organization} channel={channel} setChannel={setChannel} scope={scope} />
      <div data-workspace-target="reports"><StatisticsReport range={range} organizationLabel={organizationLabel} organization={organization} channel={channel} onScope={setScope}/></div>
    </>}
    <section className="analysis-panel streak-panel" aria-labelledby="streak-heading">
      <h2 id="streak-heading">Серия контента</h2>
      <p>День засчитывается, если в календаре был хотя бы один пост и все посты этого дня опубликованы.</p>
      <div className="streak-values">
        <div><span className="metric-icon missed"><Flame size={19} aria-hidden="true" /></span><div><strong>{streaks.current ? `${countDays(streaks.current)} подряд без пропусков` : 'Серия ещё не началась'}</strong><span>Текущая серия</span></div></div>
        <div><span className="metric-icon published"><Trophy size={18} aria-hidden="true" /></span><div><strong>{countDays(streaks.longest)}</strong><span>Самая длинная серия в этом месяце</span></div></div>
      </div>
    </section>
  </main>
}
