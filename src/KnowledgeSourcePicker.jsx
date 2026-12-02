import {useRef,useState} from 'react'
import {api} from './Access'
import {todayKey} from './calendar'

export function knowledgePageUrl(organization,row){
  return '/api/organizations/'+encodeURIComponent(organization)+'/knowledge-documents/'+encodeURIComponent(row.documentId)+
    '/revisions/'+encodeURIComponent(row.revision)+'/pages/'+encodeURIComponent(row.page)
}

export function KnowledgeRevisionCheck({organization,reference}){
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  async function check(){
    setBusy(true);setMessage('')
    try{
      const response=await fetch(knowledgePageUrl(organization,reference),{method:'HEAD',credentials:'same-origin',cache:'no-store',redirect:'error'})
      if(response.ok)setMessage('Цитата относится к действующей редакции.')
      else if(response.status===404)setMessage('Эта редакция недоступна. Выберите выдержку из действующего документа.')
      else if(response.status===401 || response.status===403)setMessage('Проверьте вход и доступ к документам организации.')
      else setMessage('Сервер не подтвердил редакцию. Повторите проверку позже.')
    }catch{setMessage('Нет связи с сервером. Проверьте редакцию позже.')}
    finally{setBusy(false)}
  }
  return <div><button type="button" className="secondary" disabled={busy} onClick={check}>
    {busy?'Проверяем редакцию…':'Проверить редакцию документа'}</button>
    {message && <p role="status">{message}</p>}</div>
}

export function KnowledgeSourcePicker({organization,items,onAttach,topic}){
  const [query,setQuery]=useState('')
  const [rows,setRows]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const generation=useRef(0)
  const [references,setReferences]=useState([])
  async function search(suggest=false){
    const term=suggest===true?topic:query.trim()
    if(!term||busy)return
    const request=++generation.current
    setBusy(true);setError('');setRows(null);setReferences([])
    try{
      const base='/organizations/'+encodeURIComponent(organization)
      const [data,refs]=await Promise.all([api(base+'/knowledge-search','POST',{q:term,mode:suggest===true?'combined':'text'}),suggest===true?api(base+'/knowledge-references?q='+encodeURIComponent(term)):[]])
      if(request===generation.current){setRows(data.rows);setReferences(refs)}
    }catch(failure){if(request===generation.current)setError(failure.message)}
    finally{if(request===generation.current)setBusy(false)}
  }
  return <details><summary>Цитата из базы знаний организации</summary>
    <label>Найти фрагмент документа<input maxLength={500} value={query} onChange={event=>{
      generation.current++;setQuery(event.target.value);setRows(null);setBusy(false);setError('')
    }} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();search()}}}/></label>
    <button className="secondary" type="button" disabled={busy || !query.trim()} onClick={search}>{busy?'Поиск…':'Найти фрагмент'}</button>
    {topic && <button className="secondary" type="button" disabled={busy} onClick={()=>search(true)}>Подобрать документы и справки по материалу</button>}
    {references.map(ref=><div key={ref.id}><a href={ref.url} target="_blank" rel="noopener noreferrer">{ref.name}</a> · {ref.checkedOn}
      <blockquote>{ref.information}</blockquote>{ref.expired?<small>Сведения требуют повторной проверки.</small>:<button type="button" className="secondary"
        disabled={items.length>=30||items.some(s=>s.url===ref.url&&s.excerpt===ref.information)}
        onClick={()=>onAttach({id:crypto.randomUUID(),url:ref.url,date:ref.checkedOn,excerpt:ref.information})}>Прикрепить справочные сведения</button>}</div>)}
    {error && <p role="alert">{error}</p>}
    {rows?.length===0 && <p>Совпадений в документах организации нет.</p>}
    <ul>{rows?.map(row=>{
      const url=knowledgePageUrl(organization,row)
      const attached=items.some(item=>item.url===url && item.excerpt===row.snippet)
      return <li key={url} className="my-2"><a href={url} target="_blank" rel="noopener noreferrer">
        {row.title} · ред. {row.revision} · {row.format==='pdf'?'стр.':'часть'} {row.page}{row.pageLabel && ' · '+row.pageLabel}</a>
        <blockquote className="whitespace-pre-wrap">{row.snippet}</blockquote>
        <button type="button" className="secondary" disabled={attached || !row.snippet?.trim() || items.length>=30}
          onClick={()=>onAttach({id:crypto.randomUUID(),url,date:todayKey(),excerpt:row.snippet,
            knowledgeRef:{documentId:row.documentId,revision:row.revision,page:row.page}})}>
          {attached?'Цитата прикреплена':'Прикрепить цитату'}</button>
      </li>
    })}</ul>
  </details>
}
