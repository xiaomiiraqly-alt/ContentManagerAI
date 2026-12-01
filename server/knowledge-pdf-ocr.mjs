import {pageGrid,tableFromGrid,tsvWords} from './pdf-table-grid.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {withMediaInput} from './media-input.mjs'

const run=promisify(execFile),maxScans=12,totalTime=120000,maxText=4*1024*1024
let active=0
function error(statusCode,message){return Object.assign(new Error(message),{statusCode})}
const tooLarge=()=>error(413,'Превышен предел распознавания. Разделите скан на несколько PDF (до 12 страниц без текстового слоя).')

export async function recognizePdfScans(bytes,pages,{execute=run}={}){
  const blank=pages.flatMap((page,index)=>page.trim()?[]:[index])
  if(!blank.length)return pages
  if(blank.length>maxScans)throw tooLarge()
  if(active>=2)throw error(503,'Распознавание PDF занято. Повторите позже.')
  const output=[...pages],scanTables={},deadline=Date.now()+totalTime
  let textSize=pages.reduce((size,page)=>size+Buffer.byteLength(page),0)
  async function local(program,args,maxBuffer,limit){
    const remaining=deadline-Date.now()
    if(remaining<=0)throw tooLarge()
    try{
      const result=await execute(program,args,{encoding:'buffer',timeout:Math.min(limit,remaining),killSignal:'SIGKILL',
        maxBuffer,windowsHide:true,env:{...process.env,OMP_THREAD_LIMIT:'1'}})
      if(result.stdout.length>maxBuffer)throw tooLarge()
      return Buffer.from(result.stdout)
    }catch(cause){
      if(cause.statusCode)throw cause
      if(cause.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'||cause.killed||cause.signal)throw tooLarge()
      if(cause.code==='ENOENT'||cause.code==='EACCES'||program==='tesseract')throw error(503,'Локальное распознавание недоступно. Проверьте Poppler, Tesseract и языки rus+eng.')
      throw error(422,'Не удалось подготовить страницу PDF для распознавания.')
    }
  }
  active++
  try{
    await withMediaInput(bytes,async pdf=>{
      for(const index of blank){
        const number=String(index+1)
        const png=await local('pdftoppm',['-f',number,'-l',number,'-scale-to','2000','-gray','-png','-singlefile',pdf],8*1024*1024,18000)
        if(!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw error(422,'Не удалось отрисовать страницу PDF.')
        const text=await withMediaInput(png,async image=>{
          const stdout=await local('tesseract',[image,'stdout','-l','rus+eng'],512*1024,30000)
          const grid=await pageGrid(png)
          if(grid){
            const tsv=await local('tesseract',[image,'stdout','-l','rus+eng','-c','tessedit_create_tsv=1'],1024*1024,30000)
            const table=tableFromGrid(grid,tsvWords(tsv.toString('utf8')))
            if(table)scanTables[index+1]=[table]
          }
          return stdout.toString('utf8').replace(/\r\n?/g,'\n').trim()
        })
        textSize+=Buffer.byteLength(text)
        if(textSize>maxText)throw tooLarge()
        output[index]=text
      }
    })
    Object.defineProperty(output,'scanTables',{value:scanTables})
    return output
  }finally{active--}
}
