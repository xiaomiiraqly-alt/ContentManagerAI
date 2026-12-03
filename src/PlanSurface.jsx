import {ArrowLeft, ArrowRight, CalendarSync, ClipboardPlus, Copy, FileText, LayoutGrid, Leaf, Repeat2} from 'lucide-react'
import {useLayoutEffect, useRef} from 'react'
import {formatDay, keyFromDate, weekdays} from './calendar'

const tools = [
  ['intake', 'Быстро добавить тему', ClipboardPlus],
  ['move', 'Перенести публикацию', CalendarSync],
  ['batch', 'Изменить несколько постов', Copy],
  ['series', 'Регулярные публикации', Repeat2],
  ['matrix', 'Контент-матрица', LayoutGrid],
  ['ecology', 'Экологический календарь', Leaf],
]

export function isPlanningTool(name) {
  return tools.some(([key]) => key === name)
}

export function PlanningLinks() {
  return <nav className="plan-links" aria-label="Инструменты планирования">
    {tools.map(([key, label, Icon]) => <a href={'#calendar/'+key} key={key}>
      <Icon size={17} aria-hidden="true"/><span>{label}</span><ArrowRight size={15} aria-hidden="true"/>
    </a>)}
  </nav>
}

export function PlanningTool({name, returnTo='#calendar', onReturn, children}) {
  const surface = useRef(null)
  const heading=useRef(null)
  useLayoutEffect(() => {
    const disclosure = surface.current?.querySelector(':scope > details')
    if (disclosure) disclosure.open = true
    if(name==='intake')heading.current?.focus({preventScroll:true})
  }, [name])
  const title = tools.find(([key]) => key === name)?.[1]
  return <main className="shell page plan-tool-page">
    <a className="plan-return" href={returnTo} onClick={onReturn}><ArrowLeft size={16} aria-hidden="true"/>{returnTo==='#intake'?'К входящим':'К календарю'}</a>
    <h1 tabIndex={-1} ref={heading}>{title}</h1>
    <section ref={surface} className="plan-tool-form" aria-label={title}>{children}</section>
    {name === 'intake' && <a className="plan-return" href="#calendar/bank">Открыть банк идей<ArrowRight size={16} aria-hidden="true"/></a>}
  </main>
}

export function WeekPicker({days, today, selected, onSelect, scheduled, milestones}) {
  const counts=new Map()
  for(const post of scheduled)counts.set(post.date,(counts.get(post.date)??0)+1)
  return <nav className="week-dates" aria-label="Перейти к дню недели">
    {days.map((day, i) => {
      const date = keyFromDate(day)
      const count=counts.get(date)??0
      const extra=milestones.has(date)
      return <button key={date} type="button" aria-label={formatDay(day)} aria-describedby={'week-load-'+date} aria-current={date === today ? 'date' : undefined}
        aria-pressed={date === selected} onClick={() => onSelect(day)}>
        <span>{weekdays[i]}</span><strong>{day.getUTCDate()}</strong>
        <span className="week-load" aria-hidden="true"><FileText size={12}/>{count}{extra?' ·':''}</span>
        <span className="sr-only" id={'week-load-'+date}>{'Публикаций: '+count}{extra?' · Есть сроки или события':''}</span>
      </button>
    })}
  </nav>
}
