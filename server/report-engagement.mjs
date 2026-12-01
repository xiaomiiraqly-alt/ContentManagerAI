import {platforms} from '../src/calendar.js'

const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})

export function engagementSummary(rows,dimension='format'){
  const groups=new Map()
  for(const row of rows){
    const format=row[dimension]?.trim() || (dimension==='rubric'?'Без рубрики':'Без формата')
    const platform=platforms[row.platform] ?? row.platform
    const key=JSON.stringify([platform,format])
    if(!groups.has(key))groups.set(key,{platform,format,total:0,measured:0,views:0,interactions:0})
    const group=groups.get(key)
    group.total++
    const m=row.metrics
    if(m?.views>0 && [m.reactions,m.comments,m.reposts].every(value=>Number.isSafeInteger(value) && value>=0)){
      group.measured++
      group.views+=m.views
      group.interactions+=m.reactions+m.comments+m.reposts
    }
  }
  return [...groups.values()].sort((a,b)=>a.platform.localeCompare(b.platform,'ru')||a.format.localeCompare(b.format,'ru'))
    .map(group=>({...group,rate:group.measured?number.format(100*group.interactions/group.views):'Нет данных'}))
}
