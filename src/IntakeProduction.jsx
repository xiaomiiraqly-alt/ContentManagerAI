import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'

export function IntakeProposal({path,row,onNeed}){
  const [proposal,setProposal]=useState(null),[claims,setClaims]=useState([]),[events,setEvents]=useState([])
  const [target,setTarget]=useState(''),[title,setTitle]=useState(row.title),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [mergeChoices,setMergeChoices]=useState([]),[candidate,setCandidate]=useState(''),[search,setSearch]=useState('')
  const [suggestion,setSuggestion]=useState(null)
  const eventId=useRef(crypto.randomUUID())
  const org=decodeURIComponent(path.split('/')[2])
  async function inspect(useAi){
    setBusy(true);setError('')
    try{
      const data=await api(path+'/'+row.id+'/proposal','POST',{useAi})
      setProposal(data);setClaims(data.claims);setSuggestion(data.suggestion)
      const list=await api(path.replace('/intake-tracking','/production-events'))
      setEvents(list.filter(e=>!e.legacy))
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function accept(){
    setBusy(true);setError('')
    try{
      const {id}=await api(path+'/'+row.id+'/event','POST',{id:target||eventId.current,existing:Boolean(target),
        title,revision:proposal.revision,claims,suggestion:{...suggestion,versions:suggestion.versions.map(v=>v.trim()).filter(Boolean)}})
      location.hash='#events/'+encodeURIComponent(org)+'/'+id
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section><h4>Подготовка информационного повода</h4>
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{
      const data=await api(path+'/'+row.id+'/evidence','POST',{});await inspect(false);if(!data.sources.length)setError('В заявке нет доступной ссылки или текстовых документов в проверенном ZIP.')
    }catch(e){setError(e.message)}finally{setBusy(false)}}}>Прочитать входящую ссылку и документы ZIP</button><button type="button" className="secondary" disabled={busy} onClick={()=>inspect(false)}>Выбрать исходные выдержки</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>inspect(true)}>Предложить факты локальной моделью</button></div>
    {proposal && <fieldset disabled={busy}><legend>Кандидаты в факты</legend>
      {proposal.dateEvidence && <small>Дата в источнике · {proposal.dateEvidence}</small>}
      {suggestion && <div className="fields">{[['date','Дата события'],['place','Место события'],['participants','Участники'],['result','Результат']].map(([key,label])=><label key={key}>{label}<input type={key==='date'?'date':'text'} value={suggestion[key]} onChange={e=>setSuggestion({...suggestion,[key]:e.target.value})}/></label>)}
      <label>Предлагаемое учреждение<select value={suggestion.organization} onChange={e=>setSuggestion({...suggestion,organization:e.target.value})}><option value="">Не выбрано</option>{proposal.choices.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <label>Предлагаемая рубрика<select value={suggestion.rubric} onChange={e=>setSuggestion({...suggestion,rubric:e.target.value})}><option value="">Не выбрана</option>{proposal.choices.rubrics.map(v=><option key={v}>{v}</option>)}</select></label>
      {proposal.choices.channels.map(c=><label key={c}><input type="checkbox" checked={suggestion.channels.includes(c)} onChange={e=>setSuggestion({...suggestion,channels:e.target.checked?[...suggestion.channels,c]:suggestion.channels.filter(p=>p!==c)})}/>{c}</label>)}
      <label>Варианты публикаций, по одному заголовку на строку<textarea value={suggestion.versions.join('\n')} onChange={e=>setSuggestion({...suggestion,versions:e.target.value.split('\n')})}/></label></div>}
      {proposal.claims.map(c=><label key={c}><input type="checkbox" checked={claims.includes(c)}
        onChange={e=>setClaims(current=>e.target.checked?[...current,c]:current.filter(item=>item!==c))}/> {c}</label>)}
      {proposal.missing.length>0 && <button type="button" onClick={()=>onNeed('Уточнить: '+proposal.missing.join(', '))}>Запросить сведения · {proposal.missing.join(', ')}</button>}
      {proposal.matches.length>0 && <p>Похожие заявки: {proposal.matches.map(m=>m.title).join(', ')}. Их можно связать с тем же поводом.</p>}
      <details><summary>Найти заявку для объединения</summary>
      <label>Тема второй заявки<input value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <button type="button" onClick={async()=>{try{const result=await api(path+'?'+new URLSearchParams({q:search}));setMergeChoices(result.rows.filter(m=>m.id!==row.id));setCandidate('')}catch(e){setError(e.message)}}}>Найти входящую заявку</button>
      {mergeChoices.length>0 && <><select aria-label="Заявка для объединения" value={candidate} onChange={e=>setCandidate(e.target.value)}><option value="">Выбрать</option>
       {mergeChoices.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select>
       <button type="button" disabled={!candidate} onClick={async()=>{try{await api(path+'/'+row.id+'/merge','POST',{child:candidate});setMergeChoices([]);await inspect(false)}catch(e){setError(e.message)}}}>Сохранить общую группу</button></>}</details>
      {proposal.matches.map(m=><button type="button" key={m.id} onClick={async()=>{setBusy(true);try{await api(path+'/'+row.id+'/merge','POST',{child:m.id});await inspect(false)}catch(e){setError(e.message)}finally{setBusy(false)}}}>Объединить заявку «{m.title}» с этой</button>)}
      <label>Повод<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Создать новый</option>
        {events.map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select></label>
      {!target && <label>Название нового повода<input value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label>}
      <button type="button" className="primary" disabled={!title.trim()} onClick={accept}>Связать заявку и выбранные факты</button>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export function EventMaterial({path,organization,event,onMaterial}){
  const [channels,setChannels]=useState([]),[selected,setSelected]=useState([]),[title,setTitle]=useState(event.proposal?.versions?.[0]||event.title)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const id=useRef(crypto.randomUUID())
  useEffect(()=>{
    let active=true
    api('/workspace').then(data=>{if(active){const items=data.channels.filter(c=>c.org_id===organization)
      setChannels(items);setSelected(event.proposal?.channels?.length?event.proposal.channels:items.slice(0,1).map(c=>c.platform))}}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[organization])
  async function add(){
    setBusy(true);setError('')
    try{
      const material=await api(path+'/'+event.id+'/material','POST',{id:id.current,title,platforms:selected})
      await onMaterial(material.id);id.current=crypto.randomUUID()
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <details><summary>Создать материал из сохранённого повода</summary>
    <fieldset disabled={busy}>{event.proposal?.versions?.map(v=><button type="button" key={v} onClick={()=>setTitle(v)}>{v}</button>)}<label>Заголовок нового материала<input value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label>
    {channels.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.platform)} onChange={e=>setSelected(s=>e.target.checked?[...s,c.platform]:s.filter(p=>p!==c.platform))}/> {channelLabel(c)}</label>)}
    <button type="button" className="primary" disabled={!selected.length||!title.trim()} onClick={add}>Создать и открыть черновик</button></fieldset>
    {error && <p role="alert">{error}</p>}
  </details>
}
