import {zipSync,strToU8} from 'fflate'
import {organizations,platforms} from '../src/calendar.js'
import {placementCounters} from '../src/placement-counters.js'

const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const types={pdf:'application/pdf',csv:'text/csv; charset=utf-8',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
const ns='http://schemas.openxmlformats.org/'
const rel=ns+'officeDocument/2006/relationships'
const escape=value=>String(value??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const headers=['ID материала','Материал','Учреждение','Площадка','Версия','Рубрика','Размещение (МСК)','Наблюдение (МСК)','Источник',...Object.values(placementCounters)]
function values(row){
  return [row.id,row.title,row.organization_name??organizations[row.org_id]??row.org_id,platforms[row.platform]??row.platform,row.revision,row.rubric,
    date.format(new Date(row.confirmed_at)),row.observed_at?date.format(new Date(row.observed_at)):null,row.source,
    ...Object.keys(placementCounters).map(key=>row.metrics?.[key]??null)]
}

function csvCell(value){
  if(typeof value==='number')return String(value)
  let text=String(value??'')
  if(/^[\s]*[=+@-]|^[\t\r\n]/.test(text))text="'"+text
  return '"'+text.replaceAll('"','""')+'"'
}

function encodeCsv(rows){
  return Buffer.from('\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n')
}

function summaryCsv(summary,groups){
  const rows=[['Раздел','Группа','Показатель','Значение']]
  for(const [label,value] of summary)rows.push(['Итоги','',label,value])
  for(const [dimension,label,...counts] of groups){
    counts.forEach((value,i)=>rows.push([dimension,label,groupHeaders[i+2],value]))
  }
  return encodeCsv(rows)
}

function relationships(entries){
  return '<Relationships xmlns="'+ns+'package/2006/relationships">'+entries.map(([id,type,target])=>
    '<Relationship Id="'+id+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>'
}
function officeFile(main,parts,overrides){
  const files={'_rels/.rels':relationships([['rId1','officeDocument',main]]),...parts}
  files['[Content_Types].xml']='<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
    overrides.map(([name,type])=>'<Override PartName="/'+name+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'+xml"/>').join('')+'</Types>'
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name,value])=>[name,strToU8(value)])),{level:3}))
}

function worksheet(rows,widths){
  const cols=widths.map((width,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1"/>').join('')
  return '<worksheet xmlns="'+ns+'spreadsheetml/2006/main"><cols>'+cols+'</cols><sheetData>'+rows.map((row,i)=>
    '<row r="'+(i+1)+'">'+row.map((v,j)=>{
      const ref=String.fromCharCode(65+j)+(i+1)
      if(v==null)return ''
      return typeof v==='number'?'<c r="'+ref+'"><v>'+v+'</v></c>':
        '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+escape(v)+'</t></is></c>'
    }).join('')+'</row>').join('')+'</sheetData></worksheet>'
}

export function editorialGroups(placements){
  const groups=[]
  const dimensions=[
    ['Площадка',row=>platforms[row.platform]??row.platform],
    ['Рубрика',row=>row.rubric?.trim()||'Без рубрики'],
    ['Формат',row=>row.format?.trim()||'Без формата']
  ]
  for(const [dimension,getLabel] of dimensions){
    const buckets=new Map()
    for(const row of placements){
      const label=getLabel(row)
      if(!buckets.has(label))buckets.set(label,{ids:new Set(),count:0,measured:0})
      const bucket=buckets.get(label)
      bucket.ids.add(row.id)
      bucket.count++
      if(Object.keys(placementCounters).some(key=>row.metrics?.[key]!=null))bucket.measured++
    }
    for(const [label,bucket] of [...buckets].sort(([a],[b])=>a.localeCompare(b,'ru'))){
      groups.push([dimension,label,bucket.ids.size,bucket.count,bucket.measured])
    }
  }
  return groups
}
export function coveredEvents(placements){
  const events=new Map()
  for(const row of placements){
    if(!row.event_id && !row.event_date)continue
    const key=row.event_id?'event/'+row.event_id:'material/'+row.id+'/'+row.event_date
    let event=events.get(key)
    if(!event){
      event={key,title:row.event_title||row.title,date:row.event_date,materials:new Map()}
      events.set(key,event)
    }
    let material=event.materials.get(row.id)
    if(!material){
      material={title:row.title,organization:row.organization_name??organizations[row.org_id]??row.org_id,platforms:new Set()}
      event.materials.set(row.id,material)
    }
    material.platforms.add(platforms[row.platform]??row.platform)
  }
  return [...events.values()].sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title,'ru')||a.key.localeCompare(b.key))
    .map(event=>({...event,materials:[...event.materials.values()].map(material=>({...material,platforms:[...material.platforms].sort()}))}))
}

export function editorialFindings(placements,plan,periodEnded){
  const findings=[]
  if(periodEnded && plan.planned>plan.fulfilled){
    findings.push(['К концу периода без подтверждения: '+(plan.planned-plan.fulfilled)+' из '+plan.planned+' плановых размещений.',
      'Перед следующим периодом сверьте эти назначения с журналом размещений и внесите подтверждения состоявшихся публикаций.'])
  }
  const byPlatform=new Map()
  for(const row of placements){
    if(!byPlatform.has(row.platform))byPlatform.set(row.platform,{total:0,reach:0,reactions:0})
    const counts=byPlatform.get(row.platform)
    counts.total++
    for(const key of ['reach','reactions'])if(row.metrics?.[key]==null)counts[key]++
  }
  for(const [platform,counts] of [...byPlatform].sort(([a],[b])=>a.localeCompare(b))){
    const missing=['reach','reactions'].filter(key=>counts[key]>0)
    if(!missing.length)continue
    const name=platforms[platform]??platform
    findings.push([name+' · отсутствуют показатели в выбранном окне: '+missing.map(key=>placementCounters[key]+' — '+counts[key]+' из '+counts.total).join(', ')+'.',
      'Для '+name+' сверьте доступность этих показателей в статистике канала. Если площадка их предоставляет, добавьте наблюдение в том же возрастном окне.'])
  }
  return findings
}

export function reactionLeaders(placements,age){
  if(age==='latest')return [['Сравнение по реакциям','Выберите возраст наблюдения 24–48 часов или 6–7 суток.']]
  const groups=new Map()
  for(const row of placements){
    if(!groups.has(row.platform))groups.set(row.platform,{total:0,known:0,max:-1,leaders:[]})
    const group=groups.get(row.platform)
    group.total++
    const reactions=row.metrics?.reactions
    if(reactions==null)continue
    group.known++
    if(reactions<group.max)continue
    if(reactions>group.max)group.leaders=[]
    group.max=reactions
    group.leaders.push(row)
  }
  const lines=[]
  for(const [platform,group] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    const label=platforms[platform]??platform
    lines.push([label+' · охват сравнения','Счётчик реакций известен для '+group.known+' из '+group.total+' размещений.'])
    const leaders=group.leaders.sort((a,b)=>String(a.id).localeCompare(String(b.id))||a.revision-b.revision||String(a.channel_id).localeCompare(String(b.channel_id)))
    for(const row of leaders){
      const org=row.organization_name??organizations[row.org_id]??row.org_id
      lines.push([label+' · максимум реакций',group.max+' — '+row.title+' · '+org+' · версия '+row.revision+' · '+date.format(new Date(row.confirmed_at))+' МСК'])
    }
  }
  return lines.length?lines:[['Сравнение по реакциям','За выбранный период размещений нет.']]
}

const groupHeaders=['Группа','Название','Материалы','Размещения','С показателями']

function workbook(summary,rows,groups){
  const main='xl/workbook.xml',first='xl/worksheets/sheet1.xml',second='xl/worksheets/sheet2.xml'
  return officeFile(main,{
    [main]:'<workbook xmlns="'+ns+'spreadsheetml/2006/main" xmlns:r="'+rel+'"><sheets><sheet name="Итоги" sheetId="1" r:id="rId1"/><sheet name="Размещения" sheetId="2" r:id="rId2"/><sheet name="Редакционная сводка" sheetId="3" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relationships([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','worksheets/sheet2.xml'],['rId3','worksheet','worksheets/sheet3.xml']]),
    'xl/worksheets/sheet3.xml':worksheet([groupHeaders,...groups],[16,34,18,18,21]),
    [first]:worksheet(summary,[32,65]),[second]:worksheet([headers,...rows],[38,55,36,16,10,22,22,22,28,15,15,15,15,18])
  },[[main,'spreadsheetml.sheet.main'],[first,'spreadsheetml.worksheet'],[second,'spreadsheetml.worksheet'],['xl/worksheets/sheet3.xml','spreadsheetml.worksheet']])
}

function document(summary,rows,groups,title){
  const paragraph=(text,bold=false)=>'<w:p><w:r>'+(bold?'<w:rPr><w:b/></w:rPr>':'')+'<w:t xml:space="preserve">'+escape(text)+'</w:t></w:r></w:p>'
  const main='word/document.xml'
  const body=paragraph(title,true)+summary.map(([key,value])=>paragraph(key+' — '+value)).join('')+
    paragraph('Редакционная сводка',true)+groups.map(([dimension,label,materials,count,measured])=>
      paragraph(dimension+' · '+label+' — материалов: '+materials+', размещений: '+count+', с показателями: '+measured)).join('')+
    paragraph('Реестр публикаций',true)+rows.map(row=>paragraph(row[1],true)+paragraph(row[2]+' · '+row[3]+' · версия '+row[4]+' · '+row[6]+' МСК')+
      paragraph('Рубрика — '+(row[5]||'Без рубрики'))+paragraph(row[7]?'Наблюдение — '+row[7]+' МСК · '+row[8]:'Нет снимка')+
      paragraph(headers.slice(9).map((label,i)=>label+' — '+(row[i+9]??'нет данных')).join(' · '))).join('')
  return officeFile(main,{[main]:'<w:document xmlns:w="'+ns+'wordprocessingml/2006/main"><w:body>'+body+
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:bottom="1134" w:left="1134" w:right="1134"/></w:sectPr></w:body></w:document>'},[[main,'wordprocessingml.document.main']])
}

export async function exportPlacements(reply,q,placements,planSummary=[]){
  const rows=placements.map(values)
  const summary=[['Период (МСК)',q.start+' — '+q.end],['Учреждение',q.organization==='all'?'Все доступные учреждения':q.organizationName??placements[0]?.organization_name??'Выбранная организация'],
    ['Площадка',platforms[q.platform]??'Все площадки'],['Возраст наблюдения',{latest:'Любой',day:'24–48 часов',week:'6–7 суток'}[q.age]],
    ['Материалы',new Set(placements.map(r=>r.id)).size],['Согласованные версии',new Set(placements.map(r=>r.id+'/'+r.revision)).size],
    ['Размещения',rows.length],['Размещения со снимком',placements.filter(r=>r.observed_at).length]]
  const title=q.layout?.title??'Отчёт по размещениям'
  if(q.layout)summary.unshift(['Название отчёта',title],['Версия шаблона',q.layout.version])
  if(q.channel)summary.push(['Канал',q.channel])
  if(q.rubric)summary.push(['Отбор по рубрике',q.rubric])
  if(q.format)summary.push(['Отбор по формату',q.format])
  const groups=q.view==='csv'?[]:editorialGroups(placements)
  if(q.view!=='csv')summary.push(...planSummary,...(!q.layout || q.layout.sections.includes('leaders')?reactionLeaders(placements,q.age):[]))
  if(q.view!=='csv' && (!q.layout || q.layout.sections.includes('events'))){
    const events=coveredEvents(placements)
    summary.push(['Освещённые мероприятия',events.length])
    for(const event of events){
      summary.push([event.date||'Дата не указана',event.title])
      for(const material of event.materials)summary.push([material.organization,material.title+' · '+material.platforms.join(', ')])
    }
  }
  const summaryOnly=q.view==='summary-csv'
  const format=summaryOnly?'csv':q.view
  const prefix=summaryOnly?'editorial-summary-':'placements-'
  let body
  if(summaryOnly)body=summaryCsv(summary,groups)
  else if(format==='pdf'){
    const {placementPdf}=await import('./placement-pdf.mjs')
    body=placementPdf(summary,rows,[groupHeaders,...groups],title)
  }else body=format==='xlsx'?workbook(summary,rows,groups):format==='docx'?document(summary,rows,groups,title):
    encodeCsv([[...headers,'Событие','Дата события'],...rows.map((row,i)=>[...row,placements[i].event_title||(placements[i].event_date?placements[i].title:''),placements[i].event_date])])
  return reply.type(types[format]).header('Cache-Control','private, no-store')
    .header('Content-Disposition','attachment; filename="'+prefix+q.start+'_'+q.end+'.'+format+'"').send(body)
}
