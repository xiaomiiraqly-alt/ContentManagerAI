import {telegramArchive} from './telegram-archive.js'

function parseDelimited(text,delimiter){
  const rows=[]
  let cells=[],value='',quoted=false,closed=false
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted && c==='"' && text[i+1]==='"'){value+='"';i++;continue}
    if(c==='"' && (quoted || (!value&&!closed))){quoted=!quoted;closed=!quoted;continue}
    if(!quoted && (c===delimiter||c==='\n')){
      cells.push(value.replace(/\r$/,''));value='';closed=false
      if(c==='\n'){if(cells.some(Boolean))rows.push(cells);cells=[]}
    }else if(closed && c!=='\r')throw Error('После закрывающей кавычки ожидается разделитель.')
    else value+=c
  }
  if(quoted)throw Error('Не закрыта кавычка в архивной таблице.')
  cells.push(value.replace(/\r$/,''));if(cells.some(Boolean))rows.push(cells)
  const headers=(rows.shift()??[]).map(h=>h.trim())
  if(!['externalId','url','text','publishedAt'].every(key=>headers.includes(key)))throw Error('Нужны колонки externalId, url, text, publishedAt.')
  return rows.map((row,i)=>{
    if(row.length!==headers.length)throw Error('Число ячеек отличается от заголовка в строке '+(i+2))
    const entry=Object.fromEntries(headers.map((h,n)=>[h,row[n]]))
    for(const field of ['media','statistics'])if(entry[field])entry[field]=JSON.parse(entry[field]);else delete entry[field]
    if(entry.hashtags)entry.hashtags=entry.hashtags.split(/\s+/).filter(Boolean)
    return entry
  })
}
export function archiveFile(name,text,channel){
  const source=text.replace(/^\uFEFF/,'').trim()
  const ext=name.split('.').at(-1).toLowerCase()
  if(ext==='csv'||ext==='tsv')return parseDelimited(source,ext==='tsv'?'\t':source.split('\n')[0].includes(';')?';':',')
  if(ext==='txt')return source.split(/\r?\n---\r?\n/).map((part,i)=>{
    const [externalId,publishedAt,url,...lines]=part.split(/\r?\n/)
    if(!externalId||!publishedAt||!url||!lines.join('').trim())throw Error('Блок '+(i+1)+': нужны ID, дата ISO, URL и текст на отдельных строках.')
    return {externalId,publishedAt,url,text:lines.join('\n')}
  })
  if(ext==='html'||ext==='htm'){
    const template=document.createElement('template')
    template.innerHTML=source
    return Array.from(template.content.querySelectorAll('article[data-id]'),node=>({
      externalId:node.dataset.id,publishedAt:node.querySelector('time')?.getAttribute('datetime'),
      url:node.querySelector('a[href]')?.getAttribute('href'),text:node.querySelector('[data-text]')?.textContent?.trim()
    }))
  }
  const raw=JSON.parse(source)
  return Array.isArray(raw)?raw:telegramArchive(raw,channel)
}
