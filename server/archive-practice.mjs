import {sql} from 'drizzle-orm'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {summarizeChannelStyle} from '../src/style-examples.js'

const weekdays=['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота']
const stop=new Set('также можно этого своих этого который которая сегодня однако было этого одним наших более после нашей время будет этого такие этой этом всем имеют этом того года которые этом такое всех даже другие только могут этом таким'.split(' '))
export function analyzePractice(platform,rows,visuals=[]){
  const tags=new Map(),rubrics=new Map(),vocabulary=new Map(),days=new Map(),visual=new Map(),stats=new Map(),suggestions=[]
  function record(map,key,row){if(!key)return;const x=map.get(key)||{label:key,count:0,examples:[]};x.count++;if(x.examples.length<3)x.examples.push({id:row.id,url:row.source_url,quote:row.original_text.slice(0,200)});map.set(key,x)}
  function ranked(map){return [...map.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'ru')).slice(0,8)}
  for(const row of rows){
    const meta=row.metadata||{},text=row.original_text
    record(rubrics,meta.rubric,row)
    for(const word of new Set(text.toLowerCase().match(/[а-яё]{5,}/gu)||[]))if(!stop.has(word))record(vocabulary,word,row)
    for(const tag of new Set([...(meta.hashtags||[]),...(text.match(/#[\p{L}\p{N}_]+/gu)||[])]))record(tags,tag,row)
    const date=new Date(new Date(row.published_at).getTime()+10800000)
    record(days,weekdays[date.getUTCDay()]+' · '+String(date.getUTCHours()).padStart(2,'0')+':00 МСК',row)
    for(const [metric,value] of Object.entries(meta.statistics||{}))if(Number.isFinite(value)&&meta.rubric){
      const key=metric+' / '+meta.rubric,group=stats.get(key)||{metric,rubric:meta.rubric,values:[],example:row}
      group.values.push(value);stats.set(key,group)
    }
  }
  for(const {row,label} of visuals)record(visual,label,row)
  const metrics=[...stats.values()].filter(g=>g.values.length>=2).map(g=>{
    const v=g.values.sort((a,b)=>a-b),mid=Math.floor(v.length/2)
    return {metric:g.metric,rubric:g.rubric,count:v.length,median:(v[mid]+v[Math.floor((v.length-1)/2)])/2,url:g.example.source_url}
  }).sort((a,b)=>a.metric.localeCompare(b.metric)||b.median-a.median)
  const style=summarizeChannelStyle(rows),topTags=ranked(tags),rhythm=ranked(days),visualStyles=ranked(visual),themes=ranked(rubrics),lexicon=ranked(vocabulary)
  function suggest(kind,scope,key,value,example){if(value && example)suggestions.push({kind,scope,key,value,example})}
  if(topTags[0])suggest('channel',platform,'hashtags',topTags.slice(0,3).map(t=>t.label).join(' '),topTags[0].examples[0])
  if(rhythm[0])suggest('channel',platform,'schedule',rhythm.slice(0,3).map(t=>t.label).join(', '),rhythm[0].examples[0])
  if(style.groups[0])suggest('layer','channel:'+platform,'formatting',style.groups[0].rule,style.groups[0].examples[0])
  if(visualStyles[0])suggest('layer','channel:'+platform,'media','Типичный формат архивного фото: '+visualStyles[0].label,visualStyles[0].examples[0])
  if(lexicon[0])suggest('profile','','formatting','В материалах '+platform+' встречается лексика: '+lexicon.slice(0,4).map(t=>t.label).join(', '),lexicon[0].examples[0])
  if(themes[0])suggest('layer','rubric:'+themes[0].label,'instructions','Сверять новые материалы с примерами цикла «'+themes[0].label+'».',themes[0].examples[0])
  return {platform,sample:rows.length,themes,series:topTags.filter(t=>t.count>1),lexicon,rhythm,visualStyles,metrics,suggestions}
}

export function registerArchivePractice(app,db,user,root){
  app.get('/api/organizations/:id/archive-practice',async req=>{
    const actor=await user(req),org=req.params.id
    const access=(await db.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND user_id=${actor.id}`)).rowCount
    if(!access)throw Object.assign(new Error('Учреждение недоступно.'),{statusCode:403})
    const rows=(await db.execute(sql`SELECT * FROM (SELECT p.*,c.platform,row_number() OVER(PARTITION BY c.platform ORDER BY p.published_at DESC,p.id) AS seq
      FROM publication_archive p JOIN channels c ON c.id=p.channel_id WHERE c.org_id=${org}) a WHERE a.seq<=100 ORDER BY a.seq`)).rows
    const files=(await db.execute(sql`SELECT * FROM (SELECT l.archive_id,f.id,f.sha256,c.platform,row_number() OVER(PARTITION BY c.platform ORDER BY p.published_at DESC,f.id) AS n
      FROM archive_media_assets l JOIN publication_archive p ON p.id=l.archive_id JOIN channels c ON c.id=p.channel_id JOIN assets f ON f.id=l.asset_id AND f.org_id=c.org_id
      WHERE c.org_id=${org} AND f.state='clean' AND f.bytes BETWEEN 1 AND 20971520 AND lower(f.name)~'[.](png|jpe?g|webp)$') a WHERE n<=8`)).rows
    const visuals=[],byId=new Map(rows.map(r=>[r.id,r]))
    for(const file of files){
      const row=byId.get(file.archive_id)
      if(!row)continue
      try{
        const data=await readFile(join(root,file.id))
        if(createHash('sha256').update(data).digest('hex')!==file.sha256)continue
        const photo=sharp(data,{limitInputPixels:40000000}),info=await photo.metadata(),stats=await photo.resize(24,24).stats()
        const {r,g,b}=stats.dominant
        const color=Math.max(r,g,b)-Math.min(r,g,b)<24?'нейтральная гамма':g>=r&&g>=b?'зелёная гамма':r>=g&&r>=b?'тёплая гамма':'холодная гамма'
        visuals.push({row,label:(info.width===info.height?'квадрат':info.width>info.height?'горизонталь':'вертикаль')+', '+color})
      }catch{/* An unreadable image contributes no visual observation. */}
    }
    return [...new Set(rows.map(r=>r.platform))].map(platform=>analyzePractice(platform,rows.filter(r=>r.platform===platform),visuals.filter(v=>v.row.platform===platform)))
  })
}
