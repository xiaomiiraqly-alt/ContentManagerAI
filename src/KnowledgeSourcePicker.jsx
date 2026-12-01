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

export function KnowledgeSourcePicker({organization,items,onAttach}){
  const [query,setQuery]=useState('')
  const [rows,setRows]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const generation=useRef(0)
  async function search(){
    if(!query.trim()||busy)return
    const request=++generation.current
    setBusy(true);setError('');setRows(null)
    try{
      const data=await api('/organizations/'+encodeURIComponent(organization)+'/knowledge-search','POST',{q:query.trim(),mode:'text'})
      if(request===generation.current)setRows(data.rows)
    }catch(failure){if(request===generation.current)setError(failure.message)}
    finally{if(request===generation.current)setBusy(false)}
  }
  return <details><summary>Цитата из базы знаний учреждения</summary>
    <label>Найти фрагмент документа<input maxLength={500} value={query} onChange={event=>{
      generation.current++;setQuery(event.target.value);setRows(null);setBusy(false);setError('')
    }} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();search()}}}/></label>
    <button className="secondary" type="button" disabled={busy || !query.trim()} onClick={search}>{busy?'Поиск…':'Найти фрагмент'}</button>
    {error && <p role="alert">{error}</p>}
    {rows?.length===0 && <p>Совпадений в документах учреждения нет.</p>}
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
