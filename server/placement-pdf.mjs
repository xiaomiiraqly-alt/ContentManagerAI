import PdfPrinter from 'pdfmake'
import files from 'pdfmake/build/vfs_fonts.js'
import {placementCounters} from '../src/placement-counters.js'

const printer=new PdfPrinter({Roboto:{
  normal:Buffer.from(files['Roboto-Regular.ttf'],'base64'),
  bold:Buffer.from(files['Roboto-Medium.ttf'],'base64')
}})
const ink='#26382e',green='#39674e'
const head=text=>({text,bold:true,color:green,fontSize:10})
const counterLabels=Object.values(placementCounters)

export function placementPdf(summary,rows,groups){
  const content=[
    {text:'Отчёт по размещениям',fontSize:21,bold:true,margin:[0,0,0,12]},
    {table:{widths:[150,'*'],body:summary.map(([key,value])=>[head(key),String(value)])},layout:'lightHorizontalLines'},
    {text:'Редакционная сводка',fontSize:16,bold:true,margin:[0,18,0,6]},
    {table:{headerRows:1,widths:['auto','*','auto','auto','auto'],body:groups.map((row,i)=>row.map(value=>i?String(value):head(value)))},layout:'lightHorizontalLines'},
    {text:'Реестр публикаций',fontSize:16,bold:true,margin:[0,18,0,6]}
  ]
  for(const row of rows){
    content.push({stack:[
      {text:row[1] || 'Без заголовка',bold:true,fontSize:12},
      {text:row[2]+' · '+row[3]+' · версия '+row[4]+' · '+row[6]+' МСК',color:green},
      {text:'Рубрика — '+(row[5] || 'Без рубрики')},
      {text:row[7]?'Наблюдение — '+row[7]+' МСК · '+row[8]:'Нет снимка'},
      {text:counterLabels.map((label,i)=>label+' — '+(row[i+9] ?? 'нет данных')).join('   ·   ')}
    ],margin:[0,6,0,6]})
  }
  if(!rows.length)content.push('За выбранный период подтверждённых размещений нет.')
  const document=printer.createPdfKitDocument({
    info:{title:'Отчёт по размещениям',author:'Пресс-служба'},pageSize:'A4',pageMargins:[40,40,40,45],
    defaultStyle:{font:'Roboto',fontSize:10,color:ink,lineHeight:1.15},
    footer:(page,pages)=>({text:page+' / '+pages,alignment:'right',fontSize:9,color:green,margin:[0,10,40,0]}),
    content
  })
  document.end()
  return document
}
