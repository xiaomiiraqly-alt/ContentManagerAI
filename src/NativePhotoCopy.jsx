import React,{useEffect,useRef,useState} from 'react'

const maxBytes=20*1024*1024
const invalid=()=>new Error('Файл повреждён или формат не поддерживается. Выберите JPEG, PNG или WebP без анимации.')
function dimensions(width,height){
  if(!width||!height||width*height>40_000_000)throw new Error('Допустимый размер исходника — до 40 мегапикселей.')
  return {width,height}
}

function inspect(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4))
  const u32=i=>view.getUint32(i)
  if(bytes.length<16)throw invalid()
  if(u32(0)===0x89504e47&&u32(4)===0x0d0a1a0a){
    if(bytes.length<33||u32(8)!==13||tag(12)!=='IHDR')throw invalid()
    const size=dimensions(u32(16),u32(20))
    for(let i=33;i+12<=bytes.length;){
      const name=tag(i+4),length=u32(i)
      if(i+length+12>bytes.length||['acTL','fcTL','fdAT','IHDR'].includes(name))throw invalid()
      if(name==='IEND'&&length===0)return {...size,type:'image/png'}
      i+=length+12
    }
    throw invalid()
  }
  if(bytes[0]===255&&bytes[1]===216){
    for(let i=2;i+4<bytes.length;){
      if(bytes[i++]!==255)throw invalid()
      while(bytes[i]===255)i++
      const marker=bytes[i++]
      if(marker===0xda||marker===0xd9||i+2>bytes.length)break
      const length=view.getUint16(i)
      if(length<2||i+length>bytes.length)throw invalid()
      if([0xc0,0xc1,0xc2].includes(marker)&&length>=8)
        return {...dimensions(view.getUint16(i+5),view.getUint16(i+3)),type:'image/jpeg'}
      i+=length
    }
    throw invalid()
  }
  if(tag(0)==='RIFF'&&tag(8)==='WEBP'&&view.getUint32(4,true)===bytes.length-8){
    let frame,canvas
    for(let i=12;i+8<=bytes.length;){
      const name=tag(i),length=view.getUint32(i+4,true),start=i+8
      if(start+length>bytes.length||name==='ANIM'||name==='ANMF')throw invalid()
      if(name==='VP8X'){
        if(canvas||length!==10||(bytes[start]&2))throw invalid()
        const u24=j=>bytes[j]+256*bytes[j+1]+65536*bytes[j+2]
        canvas=dimensions(1+u24(start+4),1+u24(start+7))
      }else if(name==='VP8L'){
        if(frame||length<5||bytes[start]!==47)throw invalid()
        const bits=view.getUint32(start+1,true)
        frame=dimensions((bits&16383)+1,((bits>>>14)&16383)+1)
      }else if(name==='VP8 '){
        if(frame||length<10||bytes[start+3]!==157||bytes[start+4]!==1||bytes[start+5]!==42)throw invalid()
        frame=dimensions(view.getUint16(start+6,true)&16383,view.getUint16(start+8,true)&16383)
      }
      i=start+length+length%2
    }
    if(frame&&(!canvas||(frame.width===canvas.width&&frame.height===canvas.height)))return {...frame,type:'image/webp'}
  }
  throw invalid()
}

async function download(id,signal){
  const response=await fetch('/api/assets/'+encodeURIComponent(id)+'/download',{signal,credentials:'same-origin',redirect:'error'})
  if(!response.ok||!response.body)throw new Error('Оригинал недоступен для скачивания.')
  const limitError=()=>new Error('Размер исходной фотографии превышает 20 МБ.')
  if(Number(response.headers.get('content-length'))>maxBytes){await response.body.cancel();throw limitError()}
  const reader=response.body.getReader(),chunks=[]
  let total=0
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      total+=value.byteLength
      if(total>maxBytes){await reader.cancel();throw limitError()}
      chunks.push(value)
    }
  }finally{reader.releaseLock()}
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

async function copy(id,settings,signal){
  const {width,height,format,fit,position='centre',quality=85}=settings
  if(![width,height].every(x=>Number.isSafeInteger(x)&&x>0&&x<=4096)||width*height>12_000_000||
    !['png','jpeg','webp'].includes(format)||!['cover','contain'].includes(fit)||
    !['centre','west','east','north','south'].includes(position)||!Number.isInteger(quality)||quality<1||quality>100)
    throw new Error('Проверьте параметры копии.')
  const bytes=await download(id,signal),header=inspect(bytes)
  const image=await createImageBitmap(new Blob([bytes],{type:header.type}),{imageOrientation:'from-image'})
  try{
    if(image.width*image.height!==header.width*header.height)throw invalid()
    const canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d')
    const scale=(fit==='cover'?Math.max:Math.min)(width/image.width,height/image.height)
    const w=scale*image.width,h=scale*image.height
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height)
    ctx.drawImage(image,(width-w)*(position==='west'?0:position==='east'?1:0.5),(height-h)*(position==='north'?0:position==='south'?1:0.5),w,h)
    const mime='image/'+format
    const result=await new Promise(resolve=>canvas.toBlob(resolve,mime,quality/100))
    if(!result||result.type!==mime)throw new Error('Браузер не поддерживает выбранный формат копии.')
    return result
  }finally{image.close()}
}

export function NativePhotoCopy(props){
  const {sourceId,settings}=props
  return <PhotoCopy key={JSON.stringify([sourceId,settings?.width,settings?.height,settings?.fit,settings?.position,settings?.format,settings?.quality])} {...props}/>
}

function PhotoCopy({sourceId,settings,disabled}){
  const [url,setUrl]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const controller=useRef(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function prepare(){
    const job=new AbortController()
    controller.current?.abort();controller.current=job
    setBusy(true);setError('');setUrl('')
    try{
      const result=await copy(sourceId,settings,job.signal)
      if(!job.signal.aborted)setUrl(URL.createObjectURL(result))
    }catch(e){if(!job.signal.aborted)setError(e.message)}
    finally{if(!job.signal.aborted)setBusy(false)}
  }
  return <div className="grid gap-2"><button type="button" className="secondary" disabled={!sourceId||disabled||busy} onClick={prepare}>
    {busy?'Подготовка копии…':'Подготовить копию в браузере'}</button>
    {error&&<small role="alert">{error}</small>}
    {url&&<><img className="max-h-64 max-w-full object-contain" src={url} alt="Предпросмотр подготовленной копии"/>
      <a href={url} download={'photo-'+settings.width+'x'+settings.height+'.'+(settings.format==='jpeg'?'jpg':settings.format)}>Скачать копию</a></>}
  </div>
}
