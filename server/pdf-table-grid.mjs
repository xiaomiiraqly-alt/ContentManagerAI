import sharp from 'sharp'
import sax from 'sax'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {withMediaInput} from './media-input.mjs'
const run=promisify(execFile)

function linePositions(length,span,pixel){
  const found=[]
  for(let n=0;n<length;n++){
    let streak=0,longest=0
    for(let i=0;i<span;i++){streak=pixel(n,i)?streak+1:0;if(streak>longest)longest=streak}
    if(longest<Math.max(28,span*.13))continue
    if(found.length && found.at(-1).end===n-1)found.at(-1).end=n
    else found.push({start:n,end:n})
    if(found.length>100)return []
  }
  return found.map(v=>Math.round((v.start+v.end)/2))
}
export async function pageGrid(png){
  let raw
  try{raw=await sharp(png,{limitInputPixels:5000000}).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true})}catch{return null}
  const {width:w,height:h}=raw.info,p=raw.data,black=(x,y)=>p[y*w+x]<110
  const ys=linePositions(h,w,(y,x)=>black(x,y)),xs=linePositions(w,h,black)
  if(ys.length<3||xs.length<3||xs.length*ys.length>1500)return null
  const intersect=(x,y)=>[-1,0,1].some(dx=>[-1,0,1].some(dy=>black(x+dx,y+dy)))
  const x=xs.filter(x=>ys.filter(y=>intersect(x,y)).length>=2),y=ys.filter(y=>x.filter(x=>intersect(x,y)).length>=2)
  if(x.length<3||y.length<3)return null
  function border(axis,constant,lo,hi){
    let marked=0,total=0
    for(let a=lo+2;a<hi-1;a++){
      if([-1,0,1].some(d=>axis==='v'?black(constant+d,a):black(a,constant+d)))marked++
      total++
    }
    return total>0 && marked/total>.68
  }
  return {x,y,w,h,border}
}
export function tableFromGrid(grid,words){
  const {x,y,border}=grid,nx=x.length-1,ny=y.length-1,occupied=new Set(),rows=[],index=(r,c)=>r*nx+c
  for(let r=0;r<ny;r++){
    const row=[]
    for(let c=0;c<nx;c++){
      if(occupied.has(index(r,c)))continue
      let col=c+1,end=r+1
      while(col<nx&&!border('v',x[col],y[r],y[r+1]))col++
      while(end<ny && Array.from({length:col-c},(_,k)=>k+c).every(k=>
        !occupied.has(index(end,k))&&!border('h',y[end],x[k],x[k+1])))end++
      for(let j=r;j<end;j++)for(let k=c;k<col;k++)occupied.add(index(j,k))
      const selected=words.filter(p=>p.x>=x[c]&&p.x<x[col]&&p.y>=y[r]&&p.y<y[end])
      row.push({text:selected.map(p=>p.text).join(' '),colspan:col-c,rowspan:end-r})
    }
    rows.push(row)
  }
  return rows.flat().some(c=>c.text)?{caption:'Таблица по границам ячеек PDF',rows}:null
}
export function tsvWords(text){
  return text.split(/\r?\n/).slice(1).flatMap(line=>{
    const f=line.split('\t'),word=f.slice(11).join(' ').trim()
    if(f[0]!=='5'||!word)return []
    return [{text:word,x:Number(f[6])+Number(f[8])/2,y:Number(f[7])+Number(f[9])/2}]
  })
}
function bboxWords(xml,grid){
  const out=[],parser=sax.parser(true);let word=null,sx=1,sy=1
  parser.onopentag=({name,attributes:a})=>{
    if(name==='page'){sx=grid.w/Number(a.width);sy=grid.h/Number(a.height)}
    if(name==='word')word={x:(Number(a.xMin)+Number(a.xMax))*sx/2,y:(Number(a.yMin)+Number(a.yMax))*sy/2,text:''}
  }
  parser.ontext=s=>{if(word)word.text+=s}
  parser.onclosetag=tag=>{if(tag==='word'&&word){out.push(word);word=null}}
  parser.write(xml).close();return out
}
export async function recoverRuledPages(bytes,pages,tables){
  const candidates=pages.flatMap((page,index)=>tables[index+1]?.some(t=>t.rows.length>=2) && !pages.scanTables?.[index+1]?[index]:[]).slice(0,12)
  if(!candidates.length)return
  const deadline=Date.now()+45000
  await withMediaInput(bytes,async file=>{
    for(const i of candidates){
      if(deadline-Date.now()<2000)break
      const range=['-f',String(i+1),'-l',String(i+1)]
      const options={encoding:'buffer',timeout:Math.min(10000,deadline-Date.now()),killSignal:'SIGKILL',maxBuffer:8*1024*1024}
      try{
        const {stdout:png}=await run('pdftoppm',[...range,'-scale-to','1600','-gray','-png','-singlefile',file],options)
        const grid=await pageGrid(png)
        if(!grid)continue
        const {stdout:boxes}=await run('pdftotext',[...range,'-bbox','-enc','UTF-8',file,'-'],options)
        const table=tableFromGrid(grid,bboxWords(boxes.toString('utf8'),grid))
        if(table)tables[i+1]=[table]
      }catch{/* Preserve the text-layer table if geometry cannot be recovered. */}
    }
  })
}
