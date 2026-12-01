import {useEffect,useState} from 'react'
import {api} from './Access'

export default function LocalIllustrations({organization,onAttach}){
  const [prompt,setPrompt]=useState(''),[rows,setRows]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0),[open,setOpen]=useState(false)
  const base='/organizations/'+encodeURIComponent(organization)+'/image-generation'
  useEffect(()=>{
    if(!open)return
    let live=true,timer
    async function read(){try{const result=await api(base);if(live){setRows(result);if(result.some(r=>r.state==='queued'||r.assetState==='quarantine'))timer=setTimeout(read,6000)}}catch(e){if(live)setMessage(e.message)}}
    read();return ()=>{live=false;clearTimeout(timer)}
  },[base,revision,open])
  async function create(){setBusy(true);try{await api(base,'POST',{prompt});setPrompt('');setRevision(n=>n+1);setMessage('Задание принято.')}catch(e){setMessage(e.message)}finally{setBusy(false)}}
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Создать локальную ИИ-иллюстрацию</summary>
    <label>Описание иллюстрации<textarea value={prompt} maxLength={1200} onChange={e=>setPrompt(e.target.value)}/></label>
    <button type="button" disabled={busy || prompt.trim().length<3} onClick={create}>Создать иллюстрацию</button>
    <ul>{rows.map(row=><li key={row.id}>{row.prompt} · {row.error || ({queued:'В очереди',ready:row.assetState==='clean'?'Проверена':'Проверка оригинала',failed:'Ошибка',cancelled:'Отменено'})[row.state]}
      {row.assetState==='clean' && onAttach && <button type="button" onClick={()=>onAttach({id:row.assetId,name:row.name,caption:'ИИ-иллюстрация'})}>Приложить с пометкой «ИИ-иллюстрация»</button>}</li>)}</ul>
    <small role="status">{message}</small></details>
}
