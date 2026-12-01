import {execFile} from 'node:child_process'
import {isAbsolute} from 'node:path'
import {promisify} from 'node:util'

const execute=promisify(execFile)
const tags={
  author:['XMP-dc:Creator','IPTC:By-line','IFD0:Artist'],
  source:['IPTC:Source','XMP-photoshop:Source','IPTC:Credit','XMP-photoshop:Credit'],
  terms:['XMP-xmpRights:UsageTerms','XMP-dc:Rights','IPTC:CopyrightNotice','IFD0:Copyright'],
  sourceDate:['ExifIFD:DateTimeOriginal','XMP-exif:DateTimeOriginal','IPTC:DateCreated','XMP-photoshop:DateCreated'],
}
const tagOptions=Object.values(tags).flat().map(tag=>'-'+tag)

function failure(statusCode,message){
  return Object.assign(new Error(message),{statusCode})
}

function strings(value){
  const values=Array.isArray(value)?value:[value]
  return values.filter(item=>typeof item==='string').map(item=>item.replace(/[\u0000-\u001f\u007f]+/g,' ').trim()).filter(Boolean)
}

function credit(row,fields,limit,combine=false){
  const values=new Set()
  for(const field of fields){
    for(const text of strings(row[field]))values.add(text)
    if(!combine && values.size)break
  }
  return [...values].join('; ').slice(0,limit)
}

function calendarDate(value){
  if(typeof value!=='string')return ''
  const match=/^(\d{4})([:-])(\d{2})\2(\d{2})(?:(?:T| )\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value.trim())
  if(!match||match[1]==='0000')return ''
  const text=[match[1],match[3],match[4]].join('-')
  const time=Date.parse(text+'T00:00:00Z')
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===text?text:''
}

export async function readPhotoCredits(absoluteFilePath,{run=execute,command=process.env.EXIFTOOL_PATH||'exiftool'}={}){
  if(typeof absoluteFilePath!=='string'||!isAbsolute(absoluteFilePath)||absoluteFilePath.includes('\0'))
    throw failure(422,'Укажите локальный файл фотографии.')
  if(command!=='exiftool'&&(typeof command!=='string'||!isAbsolute(command)))
    throw failure(503,'Некорректный путь к локальному ExifTool.')
  let output
  try{
    output=await run(command,['-config','','-j','-G1','-if','$MIMEType =~ m{^image/}',...tagOptions,absoluteFilePath],
      {shell:false,windowsHide:true,timeout:15000,maxBuffer:256*1024,encoding:'utf8'})
  }catch(error){
    if(['ENOENT','EACCES','EPERM','ENOEXEC'].includes(error.code)||error.killed)
      throw failure(503,'Локальный ExifTool недоступен или превысил время обработки.')
    throw failure(422,'Не удалось прочитать метаданные фотографии.')
  }
  let row
  try{
    const rows=JSON.parse(output.stdout)
    if(!Array.isArray(rows)||rows.length!==1||!rows[0]||typeof rows[0]!=='object'||Array.isArray(rows[0]))throw Error()
    row=rows[0]
  }catch{throw failure(422,'Не удалось прочитать метаданные фотографии.')}
  return {author:credit(row,tags.author,500),source:credit(row,tags.source,2048),
    sourceDate:tags.sourceDate.map(tag=>calendarDate(row[tag])).find(Boolean)||'',terms:credit(row,tags.terms,4000,true)}
}
