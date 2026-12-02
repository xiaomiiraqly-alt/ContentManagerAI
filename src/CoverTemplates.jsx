import {useEffect,useState} from 'react'
import {api} from './Access'

async function encodeLogo(file) {
  if (!file) return null
  const bitmap=await createImageBitmap(file)
  try {
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,384/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    const ctx=canvas.getContext('2d')
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    const bytes=ctx.getImageData(0,0,canvas.width,canvas.height).data
    let binary=''
    for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return {width:canvas.width,height:canvas.height,pixels:btoa(binary)}
  } finally {bitmap.close()}
}

async function restoreLogo(logo) {
  if (!logo) return null
  const canvas=document.createElement('canvas')
  canvas.width=logo.width
  canvas.height=logo.height
  const ctx=canvas.getContext('2d')
  const rgba=ctx.createImageData(logo.width,logo.height)
  rgba.data.set(Uint8Array.from(atob(logo.pixels),char=>char.charCodeAt(0)))
  ctx.putImageData(rgba,0,0)
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
  if(!blob) throw new Error('Не удалось восстановить логотип')
  return new File([blob],'Логотип шаблона.png',{type:'image/png'})
}

export default function CoverTemplates({org,admin,format,corner,position,logoFile,locked,onApply}) {
  const base='/organizations/'+encodeURIComponent(org)+'/cover-template'
  const [list,setList]=useState([])
  const [selected,setSelected]=useState('')
  const [name,setName]=useState('')
  const [loaded,setLoaded]=useState(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    api(base+'s').then(rows=>{if(active)setList(rows)}).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[base])
  async function apply() {
    setBusy(true)
    try {
      const row=await api(base+'?name='+encodeURIComponent(selected))
      const file=await restoreLogo(row.settings.logo)
      onApply(row.settings,file)
      setLoaded(row)
      setName(row.name)
      setMessage('Шаблон применён')
    } catch(e){setMessage(e.message)}
    finally{setBusy(false)}
  }
  async function save() {
    setBusy(true)
    try {
      const label=name.trim()
      const revision=loaded?.name===label ? loaded.revision : 0
      const settings={format,corner,position,logo:await encodeLogo(logoFile)}
      const result=await api(base,'PUT',{name:label,settings,revision})
      const row={name:label,revision:result.revision}
      setLoaded(row)
      setList(previous=>[...previous.filter(item=>item.name!==label),row].sort((a,b)=>a.name.localeCompare(b.name,'ru')))
      setSelected(label)
      setMessage('Шаблон сохранён для организации')
    } catch(e){setMessage(e.message)}
    finally{setBusy(false)}
  }
  return <fieldset disabled={busy}>
    <legend>Шаблоны обложек организации</legend>
    <label>Шаблон обложки<select aria-label="Шаблон обложки" value={selected} onChange={e=>setSelected(e.target.value)}>
      <option value="">Выберите шаблон</option>
      {list.map(row=><option key={row.name}>{row.name}</option>)}
    </select></label>
    <button type="button" className="secondary" disabled={!selected || locked} onClick={apply}>Применить шаблон обложки</button>
    {admin && <>
      <label>Название шаблона обложки<input maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={!name.trim()} onClick={save}>Сохранить оформление организации</button>
    </>}
    {message && <small role="status">{message}</small>}
  </fieldset>
}
