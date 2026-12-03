import {ArrowLeft, ArrowRight, CalendarSync, ClipboardPlus, Copy, LayoutGrid, Leaf, Repeat2} from 'lucide-react'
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

export function PlanningTool({name, children}) {
  const surface = useRef(null)
  useLayoutEffect(() => {
    const disclosure = surface.current?.querySelector(':scope > details')
    if (disclosure) disclosure.open = true
  }, [name])
  const title = tools.find(([key]) => key === name)?.[1]
  return <main className="shell page plan-tool-page">
    <a className="plan-return" href="#calendar"><ArrowLeft size={16} aria-hidden="true"/>К календарю</a>
    <h1>{title}</h1>
    <section ref={surface} className="plan-tool-form" aria-label={title}>{children}</section>
    {name === 'intake' && <a className="plan-return" href="#calendar/bank">Открыть банк идей<ArrowRight size={16} aria-hidden="true"/></a>}
  </main>
}

export function WeekPicker({days, today, selected, onSelect, entries}) {
  return <nav className="week-dates" aria-label="Перейти к дню недели">
    {days.map((day, i) => {
      const date = keyFromDate(day)
      return <button key={date} type="button" aria-label={formatDay(day)} aria-current={date === today ? 'date' : undefined}
        aria-pressed={date === selected} data-scheduled={entries.has(date)} onClick={() => onSelect(day)}>
        <span>{weekdays[i]}</span><strong>{day.getUTCDate()}</strong>
      </button>
    })}
  </nav>
}
