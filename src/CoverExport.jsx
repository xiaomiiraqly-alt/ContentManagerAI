import CoverTemplates from './CoverTemplates'
import CarouselPanel,{saveBlob} from './CarouselPanel'
import {useEffect,useRef,useState} from 'react'

const sizes={'Квадрат':[1080,1080],'Вертикальная карточка':[1080,1350],'Горизонтальная обложка':[1280,720]}

export default function CoverExport({image,title,org,admin,brandColor}) {
  const [format,setFormat]=useState('Квадрат')
  const [position,setPosition]=useState(50)
  const [generated,setGenerated]=useState(false)
  const [ready,setReady]=useState(false)
  const [error,setError]=useState('')
  const [logoFile,setLogoFile]=useState(null)
  const [corner,setCorner]=useState('right')
  const [sourceFile,setSourceFile]=useState(null)
  const [formatLocked,setFormatLocked]=useState(false)
  const canvas=useRef(null)
  const [width,height]=sizes[format]
  useEffect(()=>{
    let active=true
    setReady(false);setError('')
    const photo=new Image()
    const logo=logoFile ? new Image() : null
    const logoUrl=logoFile ? URL.createObjectURL(logoFile) : null
    function render() {
      if(!photo.naturalWidth || (logo && !logo.naturalWidth)) return
      if(!active) return
      const ctx=canvas.current.getContext('2d')
      const scale=Math.max(width/photo.naturalWidth,height/photo.naturalHeight)
      const w=photo.naturalWidth*scale,h=photo.naturalHeight*scale
      ctx.clearRect(0,0,width,height)
      ctx.drawImage(photo,(width-w)*position/100,(height-h)*position/100,w,h)
      if(brandColor){ctx.fillStyle=brandColor;ctx.fillRect(0,height-Math.round(height*.013),width,Math.round(height*.013))}
      if(logo) {
        const inset=Math.round(width*.035)
        const scale=Math.min(width*.22/logo.naturalWidth,height*.14/logo.naturalHeight)
        const logoWidth=logo.naturalWidth*scale
        const x=corner==='right' ? width-inset-logoWidth : inset
        ctx.drawImage(logo,x,inset,logoWidth,logo.naturalHeight*scale)
      }
      if(generated) {
        ctx.font='bold 24px sans-serif'
        const caption='Изображение создано ИИ'
        ctx.fillStyle='rgba(0,0,0,.8)'
        ctx.fillRect(20,height-68,ctx.measureText(caption).width+28,48)
        ctx.fillStyle='white'
        ctx.fillText(caption,34,height-36)
      }
      setReady(true)
    }
    photo.onerror=()=>{if(active)setError('Не удалось открыть изображение')}
    photo.onload=render
    if(logo) {
      logo.onload=render
      logo.onerror=()=>{if(active)setError('Не удалось прочитать логотип. Выберите другой PNG.')}
      logo.src=logoUrl
    }
    const sourceUrl=sourceFile ? URL.createObjectURL(sourceFile) : null
    photo.src=sourceUrl || image
    return ()=>{active=false;if(logoUrl) URL.revokeObjectURL(logoUrl);if(sourceUrl) URL.revokeObjectURL(sourceUrl)}
  },[image,width,height,position,generated,logoFile,corner,sourceFile,brandColor])
  const filename=(title.trim().slice(0,70).replace(/[<>:"/\\|?*]/g,'-') || 'Обложка')+'-'+width+'x'+height
  function download() {
    canvas.current.toBlob(blob=>{
      if(!blob){setError('Не удалось подготовить PNG');return}
      saveBlob(blob,filename+'.png')
    },'image/png')
  }
  return <details><summary>Подготовить обложку</summary>
    {org && <CoverTemplates org={org} admin={admin} format={format} position={position} corner={corner} logoFile={logoFile} locked={formatLocked}
      onApply={(settings,file)=>{
        setFormat(settings.format)
        setPosition(settings.position)
        setCorner(settings.corner)
        setLogoFile(file)
      }}/>}
    <label>Формат обложки<select disabled={formatLocked} value={format} onChange={e=>setFormat(e.target.value)}>
      {Object.entries(sizes).map(([name,[w,h]])=><option key={name} value={name}>{name} · {w} × {h}</option>)}
    </select></label>
    {formatLocked && <small>Все карточки серии используют один формат.</small>}
    <label>Изображение для кадра<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{setSourceFile(e.target.files[0] || null);e.target.value=''}}/></label>
    {sourceFile && <button type="button" onClick={()=>setSourceFile(null)}>Вернуть изображение поста</button>}
    <label>Положение кадра<input type="range" min="0" max="100" value={position} onChange={e=>setPosition(Number(e.target.value))}/></label>
    <label><input type="checkbox" checked={generated} onChange={e=>setGenerated(e.target.checked)}/> Изображение создано ИИ</label>
    <label>Логотип организации (PNG)<input key={logoFile ? 'selected' : 'empty'} type="file" accept="image/png" onChange={e=>setLogoFile(e.target.files[0] || null)}/></label>
    {logoFile && <>
      <label>Положение логотипа<select value={corner} onChange={e=>setCorner(e.target.value)}>
        <option value="right">Вверху справа</option><option value="left">Вверху слева</option>
      </select></label>
      <button type="button" className="secondary" onClick={()=>setLogoFile(null)}>Убрать логотип · {logoFile.name}</button>
    </>}
    <canvas className="block h-auto max-w-full" ref={canvas} width={width} height={height} aria-label="Обложка для экспорта"/>
    <button type="button" className="secondary" disabled={!ready} onClick={download}>Скачать обложку PNG</button>
    <CarouselPanel canvas={canvas} ready={ready} filename={filename} onLockFormat={setFormatLocked} sourceName={sourceFile?.name || title || 'Обложка'}/>
    {error && <span role="alert">{error}</span>}
  </details>
}


