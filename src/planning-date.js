import {dateFromKey} from './calendar.js'

const dateFormat=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
export const planningDate=day=>dateFormat.format(dateFromKey(day))
export function planningPeriod(from,to){
  return from===to?planningDate(from):dateFormat.formatRange(dateFromKey(from),dateFromKey(to))
}
