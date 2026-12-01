import {placementCounters,statisticsHeader} from '../src/placement-counters.js'

export function parseStatisticsCsv(content,fail){
  const text=content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
  const rows=[]
  let fields=[],field='',quoted=false,closed=false,line=1,start=1
  const invalid=message=>fail(422,'Строка '+start+'. '+message)
  for(let i=0;i<=text.length;i++){
    const c=text[i]
    if(quoted){
      if(c===undefined)invalid('Незакрытые кавычки')
      if(c==='"' && text[i+1]==='"'){field+='"';i++;continue}
      if(c==='"'){quoted=false;closed=true;continue}
      if(c==='\n')line++
      field+=c
    }else if(c===';' || c==='\n' || c===undefined){
      fields.push(field)
      field='';closed=false
      if(c!==';'){
        if(fields.length>1 || fields[0].trim())rows.push({line:start,fields})
        fields=[];start=++line
      }
    }else if(c==='"' && !field && !closed)quoted=true
    else{
      if(c==='"' || closed)invalid('Некорректные кавычки')
      field+=c
    }
    if(rows.length>501)fail(422,'В одном файле допускается до 500 наблюдений')
  }
  if(JSON.stringify(rows.shift()?.fields)!==JSON.stringify(statisticsHeader))
    fail(422,'Заголовок CSV должен совпадать с шаблоном')
  if(!rows.length)fail(422,'Файл не содержит наблюдений')
  return rows.map(({line,fields})=>{
    start=line
    if(fields.length!==statisticsHeader.length)invalid('Проверьте количество столбцов')
    const [at,source,...counts]=fields.map(value=>value.trim())
    const local=at.replace(' ','T')
    const date=new Date(local+':00+03:00')
    if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local) || !Number.isFinite(date.getTime()) ||
      new Date(date.getTime()+10800000).toISOString().slice(0,16)!==local)invalid('Ожидается время МСК в формате ГГГГ-ММ-ДД ЧЧ:ММ')
    if(!source || source.length>200)invalid('Укажите источник длиной до 200 символов')
    const metrics=Object.fromEntries(Object.keys(placementCounters).map((key,i)=>{
      const value=counts[i]
      if(value && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))))invalid('Проверьте показатель «'+placementCounters[key]+'»')
      return [key,value?Number(value):null]
    }))
    return {line,source,observedAt:date.toISOString(),metrics}
  })
}
