import {extname,posix} from 'node:path'
import {inflateRawSync,crc32} from 'node:zlib'
import sax from 'sax'
import {recoverRuledPages} from './pdf-table-grid.mjs'
import {extractPdfPages} from './pdf-pages.mjs'
import {recognizePdfScans} from './knowledge-pdf-ocr.mjs'
import {extractSourcePage} from './source-pages.mjs'

const MiB=1024*1024,maxOutput=4*MiB,maxParts=500
function fail(statusCode,message){throw Object.assign(new Error(message),{statusCode})}
const invalid=()=>fail(422,'Структура документа повреждена или не поддерживается.')
const limit=()=>fail(413,'Документ превышает допустимый объём или число частей.')

function decode(bytes){
  const encoding=bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':bytes[0]===0xfe&&bytes[1]===0xff?'utf-16be':'utf-8'
  try{return new TextDecoder(encoding,{fatal:true}).decode(bytes)}catch{fail(422,'Не удалось определить кодировку текста.')}
}

// Inspect the ZIP directory first; inflate only the requested local XML part with a hard output cap.
function archive(data,names){
  let end=data.length-22
  const earliest=Math.max(0,end-65535)
  while(end>=earliest && (data.readUInt32LE(end)!==0x06054b50 || end+22+data.readUInt16LE(end+20)!==data.length))end--
  if(end<earliest||data.readUInt32LE(end+4)!==0)invalid()
  const count=data.readUInt16LE(end+10)
  if(count>2048)limit()
  let at=data.readUInt32LE(end+16),declared=0
  if(at+data.readUInt32LE(end+12)!==end || data.readUInt16LE(end+8)!==count)invalid()
  const entries=new Map()
  for(let i=0;i<count;i++){
    if(at+46>end||data.readUInt32LE(at)!==0x02014b50)invalid()
    const flags=data.readUInt16LE(at+8),method=data.readUInt16LE(at+10),crc=data.readUInt32LE(at+16)
    const packed=data.readUInt32LE(at+20),size=data.readUInt32LE(at+24),length=data.readUInt16LE(at+28)
    const next=at+46+length+data.readUInt16LE(at+30)+data.readUInt16LE(at+32)
    const offset=data.readUInt32LE(at+42)
    if(next>end||length>1024||flags&1||![0,8].includes(method))invalid()
    const name=decode(data.subarray(at+46,at+46+length))
    if(!name||name.includes('\\')||name.startsWith('/')||name.includes('\0')||name.split('/').includes('..')||entries.has(name))invalid()
    declared+=size
    if(declared>64*MiB)limit()
    entries.set(name,{size,packed,method,crc,offset})
    at=next
  }
  if(at!==end)invalid()
  if(names)names.push(...entries.keys())
  return function part(name,optional=false){
    const row=entries.get(name)
    if(!row){if(optional)return null;invalid()}
    if(row.size>8*MiB)limit()
    const off=row.offset
    if(off+30>end||data.readUInt32LE(off)!==0x04034b50||data.readUInt16LE(off+8)!==row.method)invalid()
    const n=data.readUInt16LE(off+26),start=off+30+n+data.readUInt16LE(off+28)
    if(start+row.packed>end||data.toString('utf8',off+30,off+30+n)!==name)invalid()
    const compressed=data.subarray(start,start+row.packed)
    let bytes
    try{bytes=row.method===0?compressed:inflateRawSync(compressed,{maxOutputLength:Math.max(1,row.size)})}
    catch(error){if(error.code==='ERR_BUFFER_TOO_LARGE')limit();invalid()}
    if(bytes.length!==row.size||crc32(bytes)!==row.crc)invalid()
    return decode(bytes)
  }
}

function xml(value,onOpen,onClose=()=>{},onText=()=>{}){
  if(/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(value))invalid()
  const parser=sax.parser(true),stack=[]
  let nodes=0
  parser.onopentag=node=>{
    if(stack.length>128||++nodes>300000)limit()
    const tag=node.name.split(':').pop()
    stack.push(tag)
    onOpen(tag,node.attributes,stack)
  }
  parser.onclosetag=()=>{onClose(stack.at(-1),stack);stack.pop()}
  parser.ontext=parser.oncdata=text=>onText(text,stack)
  try{parser.write(value).close()}catch(error){if(error.statusCode)throw error;invalid()}
}

function collector(){
  const pages=[],chunks=[]
  let length=0
  return {
    add(text){length+=Buffer.byteLength(text);if(length>maxOutput)limit();chunks.push(text)},
    finish(){if(pages.length>=maxParts)limit();pages.push(chunks.join('').trim());chunks.length=0},
    pages
  }
}

function word(part){
  const out=collector()
  const tables={},stack=[]
  let section=false
  xml(part('word/document.xml'),(tag,attr,path)=>{
    if(tag==='tbl'){const data={caption:'Таблица Word',rows:[]};(tables[out.pages.length+1]??=[]).push(data);stack.push({data,columns:new Map()})}
    const table=stack.at(-1),value=attr['w:val']??attr.val
    if(table && tag==='tr'){table.row=[];table.col=0;table.data.rows.push(table.row)}
    if(table && tag==='tc')table.cell={text:'',colspan:1}
    if(table?.cell && tag==='gridSpan')table.cell.colspan=Math.max(1,Math.min(16384,Number(value)||1))
    if(table?.cell && tag==='vMerge')table.cell.merge=value||'continue'
    if(tag==='br'&&Object.entries(attr).some(([k,v])=>k.split(':').pop()==='type'&&v==='page'))out.finish()
    else if(tag==='br'||tag==='cr')out.add('\n')
    else if(tag==='tab')out.add('\t')
    if(tag==='sectPr'&&path.includes('pPr'))section=true
  },(tag,path)=>{
    const table=stack.at(-1)
    if(table?.cell && tag==='p')table.cell.text+=' '
    if(table?.cell && tag==='tc'){
      const cell=table.cell;cell.text=cell.text.trim()
      if(cell.merge==='continue' && table.columns.has(table.col))table.columns.get(table.col).rowspan=(table.columns.get(table.col).rowspan||1)+1
      else {table.row.push(cell);if(cell.merge==='restart')table.columns.set(table.col,cell);else table.columns.delete(table.col)}
      table.col+=cell.colspan;delete cell.merge;table.cell=null
    }
    if(tag==='tbl')stack.pop()
    if(tag==='p'){out.add(path.includes('tc')?' ':'\n');if(section){out.finish();section=false}}
    if(tag==='tc')out.add('\t')
    if(tag==='tr')out.add('\n')
  },(text,path)=>{if(path.at(-1)==='t'){out.add(text);if(stack.at(-1)?.cell)stack.at(-1).cell.text+=text}})
  out.finish()
  Object.defineProperty(out.pages,'tables',{value:tables})
  return out.pages
}

function spreadsheet(part){
  const rels=new Map(),sheets=[],shared=[]
  xml(part('xl/_rels/workbook.xml.rels'),(tag,a)=>{
    if(tag!=='Relationship'||!a.Type?.endsWith('/worksheet'))return
    if(a.TargetMode==='External'||!a.Target||/[\\:?#%]/.test(a.Target)||a.Target.split('/').includes('..'))invalid()
    const target=a.Target.startsWith('/')?a.Target.slice(1):posix.join('xl',a.Target)
    if(!target.startsWith('xl/worksheets/')||rels.has(a.Id))invalid()
    rels.set(a.Id,target)
  })
  const referenced=new Set()
  xml(part('xl/workbook.xml'),(tag,a)=>{
    if(tag!=='sheet')return
    if(sheets.length>=maxParts)limit()
    const id=Object.entries(a).find(([key])=>key.endsWith(':id'))?.[1]
    const path=rels.get(id)
    if(!path||referenced.has(path))invalid()
    referenced.add(path);sheets.push({name:a.name,path})
  })
  if(!sheets.length)invalid()
  const strings=part('xl/sharedStrings.xml',true)
  if(strings){
    let current=[]
    xml(strings,tag=>{if(tag==='si')current=[]},tag=>{if(tag==='si')shared.push(current.join(''))},
      (text,path)=>{if(path.at(-1)==='t'&&!path.includes('rPh'))current.push(text)})
  }
  const out=collector()
  const tables={}
  let tableCells=0,mergeChecks=0
  for(const sheet of sheets){
    out.add((sheet.name||'')+'\n')
    const rows=[],merges=[]
    let cell=null,column=0,row=0,current
    tables[out.pages.length+1]=[{caption:sheet.name,rows}]
    xml(part(sheet.path),(tag,a)=>{
      if(tag==='row'){column=0;row=Number(a.r)||row+1;current=[];rows.push(current)}
      if(tag==='mergeCell' && a.ref)merges.push(a.ref)
      if(tag!=='c')return
      const letters=a.r?.match(/^([A-Z]{1,3})[1-9]\d*$/)?.[1]
      const at=letters?[...letters].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0):column+1
      if(at<=column||at>16384)invalid()
      out.add('\t'.repeat(at-column-(column?0:1)));column=at
      cell={type:a.t,fragments:[],address:a.r,col:column}
    },tag=>{
      if(tag==='c'&&cell){
        let value=cell.fragments.join('')
        if(cell.type==='s'){
          if(!/^\d+$/.test(value)||shared[Number(value)]===undefined)invalid()
          value=shared[Number(value)]
        }
        if(current){tableCells+=Math.max(1,cell.col-current.length);if(tableCells>100000)limit();while(current.length<cell.col-1)current.push({text:''});current.push({text:value,address:cell.address,row,col:cell.col})}
        out.add(value);cell=null
      }
      if(tag==='row')out.add('\n')
    },(text,path)=>{
      if(cell && (path.at(-1)==='v'||(cell.type==='inlineStr'&&path.at(-1)==='t'&&!path.includes('rPh'))))cell.fragments.push(text)
    })
    const points=new Map(rows.flat().filter(c=>c.address).map(c=>[c.address,c]))
    for(const range of merges){
      const [from,to]=range.split(':'),anchor=points.get(from),end=to?.match(/^([A-Z]+)([0-9]+)$/)
      if(!anchor||!end)continue
      const endCol=[...end[1]].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0),endRow=Number(end[2])
      anchor.colspan=endCol-anchor.col+1;anchor.rowspan=endRow-anchor.row+1
      for(const line of rows){
        if(++mergeChecks>1000000)limit()
        const index=line.find(c=>c.row)?.row
        if(index<anchor.row||index>endRow||!index)continue
        for(let i=anchor.col-1;i<Math.min(line.length,endCol);i++)if(line[i]!==anchor)line[i].covered=true
      }
    }
    tables[out.pages.length+1][0].rows=rows.map(line=>line.filter(c=>!c.covered).map(({text,colspan,rowspan})=>({text,colspan,rowspan})))
    out.finish()
  }
  Object.defineProperty(out.pages,'tables',{value:tables})
  return out.pages
}

function logicalParts(value,html){
  if(Buffer.byteLength(value)>maxOutput)limit()
  if(value.includes('\0'))invalid()
  const normalized=value.replace(/\r\n?/g,'\n')
  const forced=normalized.split('\f')
  if(forced.length>maxParts)limit()
  const out=[]
  for(const block of forced){
    const paragraphs=block.split(html?/\n+/:/\n[ \t]*\n+/).map(s=>s.trim()).filter(Boolean)
    if(!paragraphs.length){out.push('');continue}
    const groups=Math.max(1,Math.ceil(paragraphs.length/Math.max(1,Math.floor(maxParts/forced.length))))
    for(let i=0;i<paragraphs.length;i+=groups)out.push(paragraphs.slice(i,i+groups).join('\n\n'))
  }
  return out
}

export async function extractKnowledgePages(bytes,name){
  if(!(bytes instanceof Uint8Array)||!bytes.length)invalid()
  if(bytes.length>25*MiB)limit()
  const extension=extname(String(name)).toLowerCase(),data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(extension==='.pdf'){
    const pages=await extractPdfPages(data)
    const result=pages.some(page=>!page.trim())?await recognizePdfScans(data,pages):pages
    const tables={}
    for(const [index,text] of result.entries()){
      let rows=[]
      const flush=()=>{if(rows.length>=2)(tables[index+1]??=[]).push({caption:'Таблица по расположению колонок PDF',rows});rows=[]}
      for(const line of text.split('\n')){
        if(!line.trim())continue
        const cells=line.trim().split(/\t+| {2,}/)
        if(cells.length>=2 && cells.length<=100)rows.push(cells.map(text=>({text})));else flush()
      }
      flush()
    }
    Object.assign(tables,result.scanTables||{})
    await recoverRuledPages(data,result,tables)
    Object.defineProperty(result,'tables',{value:tables})
    return result
  }
  if(extension==='.docx')return word(archive(data))
  if(extension==='.xlsx')return spreadsheet(archive(data))
  if(extension==='.txt')return logicalParts(decode(data),false)
  if(extension==='.html'||extension==='.htm'){
    if(data.length>maxOutput)limit()
    const source=decode(data)
    if(/<!\s*(?:ENTITY\b|DOCTYPE\b(?!\s+html\s*>))/i.test(source))invalid()
    const {text}=extractSourcePage({raw:Buffer.from(source),contentType:'text/html; charset=utf-8'})
    return logicalParts(text,true)
  }
  fail(422,'Поддерживаются PDF, DOCX, XLSX, TXT и HTML.')
}

export function intakeZipParts(bytes){
  const names=[],part=archive(bytes,names)
  if(names.length>100)limit()
  const excerpts=[]
  for(const name of names.filter(n=>/\.(?:txt|csv|tsv|md|html?)$/i.test(n)).slice(0,20)){
    const value=part(name)
    const text=/\.html?$/i.test(name)?extractSourcePage({raw:Buffer.from(value),contentType:'text/html'}).text:value
    if(text.trim())excerpts.push({name,text:text.slice(0,8000)})
  }
  return excerpts
}
