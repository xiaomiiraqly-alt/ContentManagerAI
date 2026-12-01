import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {withMediaInput} from './media-input.mjs'

const run=promisify(execFile)
const maxPdf=25*1024*1024,maxText=4*1024*1024,maxPages=500
function fail(statusCode,message){return Object.assign(new Error(message),{statusCode})}

export async function extractPdfPages(bytes,{execute=run}={}){
  if(!(bytes instanceof Uint8Array)||!bytes.length)throw fail(422,'Выберите файл PDF.')
  if(bytes.length>maxPdf)throw fail(413,'Размер PDF превышает 25 МБ.')
  if(Buffer.from(bytes.buffer,bytes.byteOffset,Math.min(bytes.length,5)).toString('latin1')!=='%PDF-')throw fail(422,'Файл не содержит заголовок PDF.')
  const stdout=await withMediaInput(bytes,async path=>{
    try{
      const result=await execute('pdftotext',['-enc','UTF-8','-f','1','-l',String(maxPages+1),'-layout',path,'-'],
        {encoding:'buffer',timeout:30000,maxBuffer:maxText,windowsHide:true})
      return result.stdout
    }catch(error){
      if(error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw fail(413,'Объём извлечённого текста превышает 4 МБ.')
      if(error.code==='ENOENT'||error.code==='EACCES'||error.killed||error.signal)throw fail(503,'Локальный обработчик PDF недоступен или превысил время обработки.')
      throw fail(422,'Не удалось прочитать PDF. Проверьте файл и защиту паролем.')
    }
  })
  if(Buffer.byteLength(stdout)>maxText)throw fail(413,'Объём извлечённого текста превышает 4 МБ.')
  const text=Buffer.from(stdout).toString('utf8').replace(/\r\n?/g,'\n')
  const pages=text.split('\f')
  if(text.endsWith('\f'))pages.pop()
  if(pages.length>maxPages)throw fail(413,'В PDF больше 500 страниц.')
  return pages.map(page=>page.trim())
}
