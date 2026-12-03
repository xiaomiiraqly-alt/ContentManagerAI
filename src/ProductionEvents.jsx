import {OpenMaterialButton} from './OpenMaterialButton'
import {uploadOriginal} from './original-upload'
import {IntakeBots} from './IntakeBots'
import {intakeCategories} from './intake-categories'
import {EventMaterial,IntakeProposal} from './IntakeProduction'
import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {todayKey} from './calendar'
import './planning-forms.css'

const states={unconfirmed:'Не подтверждён',confirmed:'Подтверждён',disputed:'Спорный',outdated:'Устарел'}
const kinds={statement:'Утверждение',quantity:'Количественный показатель',quote:'Согласованная цитата'}
const intakeStates={new:'Новое',processing:'В обработке',waiting:'Нужны сведения',processed:'Обработано'}
const sortingStates={queued:'В очереди на сортировку',running:'ИИ определяет тему',deferred:'Сортировка отложена',waiting_text:'Ожидает текста'}
const newFact=()=>({id:crypto.randomUUID(),kind:'statement',claim:'',sourceUrl:'',sourceDate:'',excerpt:'',validUntil:'',state:'unconfirmed',materialIds:[]})

function useList(path,revision=0){
  const [result,setResult]=useState(null)
  useEffect(()=>{
    let active=true
    api(path).then(value=>{if(active)setResult({path,revision,value})}).catch(e=>{if(active)setResult({path,revision,error:e.message})})
    return ()=>{active=false}
  },[path,revision])
  return result?.path===path && result.revision===revision?result:{}
}
function useQuery(base,revision=0,filters={},initial={}){
  const [query,setQuery]=useState(initial.query??''),[offset,setOffset]=useState(initial.offset??0)
  const result=useList(base+'?'+new URLSearchParams({q:query,offset,...filters}),revision)
  return {query,offset,setOffset,search:value=>{setOffset(0);setQuery(value)},...result}
}
function Pages({list,count}){
  if(!list.offset && count<50)return null
  return <div className="flex gap-2"><button type="button" disabled={!list.offset} onClick={()=>list.setOffset(list.offset-50)}>Назад</button>
    <button type="button" disabled={count<50} onClick={()=>list.setOffset(list.offset+50)}>Далее</button></div>
}

function EventForm({path,initial,onClose,onSaved}){
  const [draft,setDraft]=useState(initial),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const materials=useQuery(path+'/materials')
  const people=useList(path.replace(/production-events$/,'production-tasks'))
  const mutation=useRef(crypto.randomUUID())
  function edit(fields){
    mutation.current=crypto.randomUUID()
    setDraft(previous=>({...previous,...fields}));setDirty(true);setError('')
  }
  function editFact(id,fields){
    edit({facts:draft.facts.map(f=>{
      if(f.id!==id)return f
      const affectsEvidence=Object.keys(fields).some(key=>['claim','kind','sourceUrl','sourceDate','excerpt','validUntil'].includes(key))
      return {...f,...fields,...(affectsEvidence?{state:'unconfirmed',checkedBy:null,checkedAt:null}:{})}
    })})
  }
  function chooseMaterial(m){
    const removing=draft.materials.some(item=>item.id===m.id)
    edit({
      materials:removing?draft.materials.filter(item=>item.id!==m.id):[...draft.materials,m],
      facts:removing?draft.facts.map(f=>({...f,materialIds:f.materialIds.filter(id=>id!==m.id)})):draft.facts
    })
  }
  async function save(e){
    e.preventDefault();if(busy)return
    setBusy(true);setError('')
    try{
      const {revision,title,description,eventDate,validUntil}=draft
      await api(path+'/'+draft.id,'PUT',{revision,title,description,eventDate,validUntil,mutation:mutation.current,organizer:draft.organizer??'',attachmentIds:draft.attachmentIds??[],...(draft.ownerId!==undefined?{ownerId:draft.ownerId}:{}),
        materialIds:draft.materials.map(m=>m.id),facts:draft.facts.map(({checkedBy,checkedAt,...fields})=>fields)})
      onSaved()
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <form onSubmit={save} className="fields"><fieldset className="wide grid gap-2" disabled={busy}>
    <legend>{initial.revision?'Информационный повод':'Новый информационный повод'}</legend>
    <label>Название повода<input required maxLength={240} value={draft.title} onChange={e=>edit({title:e.target.value})}/></label>
    <label>Описание<textarea rows={3} maxLength={8000} value={draft.description} onChange={e=>edit({description:e.target.value})}/></label>
    <label>Организатор<input maxLength={500} value={draft.organizer||''} onChange={e=>edit({organizer:e.target.value})}/></label>
    <label>Приложить оригинал к событию<input type="file" disabled={(draft.attachmentIds?.length||0)>=10} onChange={async e=>{
      const file=e.target.files[0];if(!file)return
      setBusy(true);try{const a=await uploadOriginal(file,decodeURIComponent(path.split('/')[2]));edit({attachmentIds:[...(draft.attachmentIds||[]),a.id],
        assets:[...(draft.assets||[]),{id:a.id,name:file.name,state:a.state}]})}catch(err){setError(err.message)}finally{setBusy(false)}
    }}/></label>
    {(draft.attachmentIds||[]).map(id=><button type="button" key={id} onClick={()=>edit({attachmentIds:draft.attachmentIds.filter(a=>a!==id),assets:draft.assets.filter(a=>a.id!==id)})}>Убрать вложение · {draft.assets?.find(a=>a.id===id)?.name||id}</button>)}
    <label>Ответственный за повод<select value={draft.ownerId??''} onChange={e=>edit({ownerId:e.target.value||null})}>
      <option value="">Не назначен</option>{people.value?.people.map(p=><option key={p.id} value={p.id}>{p.login}</option>)}</select></label>
    {draft.assets?.length>0 && <div>Исходные вложения{draft.assets.map(a=><div key={a.id}>{a.state==='clean'?<a href={'/api/assets/'+a.id+'/download'}>{a.name}</a>:a.name+' · проверяется'}</div>)}</div>}
    <label>Дата события<input type="date" value={draft.eventDate} onChange={e=>edit({eventDate:e.target.value})}/></label>
    <label>Актуален до<input type="date" min={draft.eventDate || undefined} value={draft.validUntil} onChange={e=>edit({validUntil:e.target.value})}/></label>
    <details><summary>Связанные материалы · {draft.materials.length}</summary>
      {draft.materials.map(m=><div key={m.id}>{m.title} <button type="button" onClick={()=>chooseMaterial(m)}>Отвязать</button></div>)}
      <label>Найти материал организации<input value={materials.query} onChange={e=>materials.search(e.target.value)}/></label>
      {materials.value?.filter(m=>!draft.materials.some(item=>item.id===m.id)).map(m=>
        <button type="button" className="secondary" key={m.id} onClick={()=>chooseMaterial(m)}>Привязать · {m.title}</button>)}
      {materials.error && <p role="alert">{materials.error}</p>}
      {materials.value && <Pages list={materials} count={materials.value.length}/>}
    </details>
    <h3>Реестр фактов</h3>
    {draft.facts.map((f,i)=><fieldset className="grid gap-2" key={f.id}><legend>Факт {i+1}</legend>
      <label>Вид<select value={f.kind} onChange={e=>editFact(f.id,{kind:e.target.value})}>{Object.entries(kinds).map(([v,s])=><option value={v} key={v}>{s}</option>)}</select></label>
      <label>Содержание<textarea required value={f.claim} maxLength={2000} onChange={e=>editFact(f.id,{claim:e.target.value})}/></label>
      <label>Источник<input type="url" value={f.sourceUrl} required={f.state==='confirmed'} maxLength={2048} onChange={e=>editFact(f.id,{sourceUrl:e.target.value})}/></label>
      <label>Дата источника<input type="date" value={f.sourceDate} required={f.state==='confirmed'} onChange={e=>editFact(f.id,{sourceDate:e.target.value})}/></label>
      <label>Выдержка<textarea value={f.excerpt} maxLength={4000} required={f.state==='confirmed'} onChange={e=>editFact(f.id,{excerpt:e.target.value})}/></label>
      <label>Факт актуален до<input type="date" value={f.validUntil} onChange={e=>editFact(f.id,{validUntil:e.target.value})}/></label>
      <label>Результат проверки<select value={f.state} onChange={e=>editFact(f.id,{state:e.target.value})}>{Object.entries(states).map(([v,s])=><option value={v} key={v}>{s}</option>)}</select></label>
      {f.checkedBy && f.state==='confirmed' && <p>Подтвердил {f.checkedBy} · {new Date(f.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
      {draft.materials.length>0 && <fieldset><legend>Публикации, использующие этот факт</legend>{draft.materials.map(m=><label key={m.id}>
        <input type="checkbox" checked={f.materialIds.includes(m.id)} onChange={e=>editFact(f.id,{materialIds:e.target.checked?[...f.materialIds,m.id]:f.materialIds.filter(id=>id!==m.id)})}/>{m.title}</label>)}</fieldset>}
      <button type="button" onClick={()=>edit({facts:draft.facts.filter(item=>item.id!==f.id)})}>Убрать факт из повода</button>
    </fieldset>)}
    <button type="button" className="secondary" disabled={draft.facts.length>=80} onClick={()=>edit({facts:[...draft.facts,newFact()]})}>Добавить факт</button>
    {error && <p role="alert">{error}</p>}
    <div className="flex gap-2"><button type="submit" className="primary">Сохранить повод</button>
      <button type="button" onClick={()=>{if(!dirty || window.confirm('Закрыть повод и сбросить несохранённые изменения?'))onClose()}}>Закрыть</button></div>
  </fieldset></form>
}

export function productionEventLink(org,id,legacy=false){
  return '#events/'+encodeURIComponent(org)+'/'+encodeURIComponent(id)+(legacy?'/legacy':'')
}

export function parseEventLocation(hash,organizations){
  if(!hash.startsWith('#events/'))return null
  const [,orgSegment,eventId,mode,...extra]=hash.split('/')
  const org=organizations.find(item=>encodeURIComponent(item.id)===orgSegment)
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if(!org || extra.length || (eventId!==undefined && !uuid.test(eventId)) || (mode!==undefined && mode!=='legacy'))return {invalid:true}
  return {org:org.id,eventId,legacy:mode==='legacy'}
}

function LegacyEvent({draft,onMaterial,onClose}){
  const [message,setMessage]=useState('')
  return <section aria-label="Ранее созданный повод"><h2>{draft.title}</h2>
    {draft.eventDate && <time dateTime={draft.eventDate}>{draft.eventDate}</time>}
    <p className="whitespace-pre-wrap">{draft.description}</p>
    <h3>Материалы организации</h3><ul>{draft.materials.map(m=><li key={m.id}>{onMaterial?
      <button type="button" onClick={async()=>{try{await onMaterial(m.id)}catch(e){setMessage(e.message)}}}>{m.title}</button>:m.title}</li>)}</ul>
    {message && <p role="status">{message}</p>}
    <button type="button" className="secondary" onClick={()=>onClose()}>К списку поводов</button>
  </section>
}

function FocusedEvent({path,organization,eventId,legacy,onMaterial}){
  const result=useList(path+(legacy?'/legacy/':'/')+encodeURIComponent(eventId))
  const list='#events/'+encodeURIComponent(organization)
  const close=()=>{location.hash=list}
  if(result.error)return <section><p role="alert">{result.error}</p><a href={list}>К списку поводов</a></section>
  if(!result.value)return <p role="status">Загружаем повод…</p>
  if(legacy)return <LegacyEvent draft={result.value} onMaterial={onMaterial} onClose={close}/>
  return <><EventForm path={path} initial={result.value} onClose={close} onSaved={close}/><EventMaterial path={path} organization={organization} event={result.value} onMaterial={onMaterial}/></>
}

function Events({organization,path}){
  const [revision,setRevision]=useState(0),[draft,setDraft]=useState(null),[message,setMessage]=useState('')
  const list=useQuery(path,revision)
  if(draft)return <EventForm key={draft.id} path={path} initial={draft} onClose={()=>setDraft(null)} onSaved={()=>{
    setRevision(n=>n+1);setDraft(null);setMessage('Повод сохранён.')
  }}/>
  return <section aria-label="Банк информационных поводов">
    <div className="event-list-actions planning-fields">
    <label>Поиск по названию<input type="search" value={list.query} onChange={e=>list.search(e.target.value)}/></label>
    <button type="button" className="primary" onClick={()=>{setMessage('');setDraft({
      id:crypto.randomUUID(),revision:0,title:'',description:'',eventDate:'',validUntil:'',materials:[],facts:[]
    })}}>Создать повод</button></div>
    {list.error && <p role="alert">{list.error}</p>}
    {list.value && <><ul>{list.value.map(row=><li key={(row.legacy?'legacy/':'event/')+row.id}><a className="underline" href={productionEventLink(organization,row.id,row.legacy)}>{row.title}</a>{row.legacy && ' · Ранее созданный повод'} {row.eventDate}</li>)}</ul>
      {!list.value.length && <p>Поводов по этому запросу нет.</p>}<Pages list={list} count={list.value.length}/></>}
    {message && <p role="status">{message}</p>}
  </section>
}

export function ProductionEvents({organization,eventId,legacy=false,onMaterial}){
  const path='/organizations/'+encodeURIComponent(organization)+'/production-events'
  if(eventId)return <FocusedEvent key={path+'/'+eventId+'/'+legacy} path={path} organization={organization}
    eventId={eventId} legacy={legacy} onMaterial={onMaterial}/>
  return <Events key={organization} path={path} organization={organization}/>
}

function PriorCorrespondence({path}){
  const {value,error}=useList(path)
  return error?<p role="alert">{error}</p>:!value?<p role="status">Загрузка переписки…</p>:<ul>
    {value.map(entry=><li key={entry.id}><p>{entry.body}</p><small>{entry.reply||'Ответ не получен.'}</small></li>)}</ul>
}

function IntakeRow({row,people,path,onSaved,onClose}){
  const [status,setStatus]=useState(row.status),[assignee,setAssignee]=useState(row.assignee || ''),[note,setNote]=useState(row.requestedDetails)
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const [queued,setQueued]=useState(false)
  const [showHistory,setShowHistory]=useState(false)
  async function save(e){
    e.preventDefault();setBusy(true);setMessage('')
    try{
      await api(path+'/'+row.id,'PUT',{revision:row.revision,status,assignee:assignee || null,requestedDetails:note})
      onSaved()
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  const dirty=status!==row.status || assignee!==(row.assignee ?? '') || note!==row.requestedDetails
  return <section><h3>{row.title}</h3>
    {row.body && <p className="whitespace-pre-wrap">{row.body}</p>}
    {row.origin && <p>Получено из {row.origin.provider==='telegram'?'Telegram':'MAX'} · чат {row.origin.chat}. {row.origin.attachments?.map((a,i)=><small key={i} className="block">{a.name||a.type}</small>)}</p>}
    {row.hasCorrespondence && <details onToggle={e=>setShowHistory(e.currentTarget.open)}><summary>Предыдущая переписка по материалу</summary>
      {showHistory && <PriorCorrespondence path={path+'/'+row.id+'/questions'}/>}</details>}
    <section aria-label="Сортировка ИИ"><h4>Сортировка ИИ</h4>
      <p>{queued?sortingStates.queued:intakeCategories[row.category]||sortingStates[row.sortingState]||'Тема ещё не определена'}{!queued && row.sortingModel && ' · '+row.sortingModel}</p>
      {!queued && row.sortingDetail && <p>{row.sortingDetail}</p>}
      {!queued && !['queued','running'].includes(row.sortingState) && <button type="button" className="secondary" disabled={busy}
        onClick={async()=>{setBusy(true);try{await api(path+'/'+row.id+'/sort','POST',{});setQueued(true);setMessage('')}catch(e){setMessage(e.message)}finally{setBusy(false)}}}>
        {row.category?'Определить тему заново':'Определить тему с ИИ'}</button>}</section>
    <IntakeProposal path={path} row={row} onNeed={value=>{setStatus('waiting');setNote(value)}}/>
    <form onSubmit={save}><fieldset disabled={busy} className="grid gap-2">
      <label>Статус обработки<select value={status} onChange={e=>setStatus(e.target.value)}>{Object.entries(intakeStates).map(([v,s])=><option value={v} key={v}>{s}</option>)}</select></label>
      <label>Ответственный<select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Не назначен</option>
        {people.map(p=><option value={p.id} key={p.id}>{p.login}</option>)}</select></label>
      <label>Какие сведения нужны<textarea maxLength={4000} required={status==='waiting'} value={note} onChange={e=>setNote(e.target.value)}/></label>
      <div className="flex gap-2"><button className="secondary">Сохранить обработку</button>
        <button type="button" onClick={()=>{if(!dirty || window.confirm('Закрыть форму и сбросить изменения?'))onClose()}}>Закрыть</button></div>
      {message && <p role="alert">{message}</p>}
    </fieldset></form>
  </section>
}

function Inbox({path,onMaterial}){
  const [version,setVersion]=useState(0),[notice,setNotice]=useState('')
  const [selection,setSelection]=useState(null)
  const [initial]=useState(()=>{
    const entry=history.state?.inboxList
    return location.hash==='#intake' && entry?.path===path?entry:{}
  })
  const [status,setStatus]=useState(initial.status??'all'),[owner,setOwner]=useState(initial.owner??'all')
  const [category,setCategory]=useState(initial.category??'all')
  const list=useQuery(path,version,{status,owner,category},initial)
  useEffect(()=>{
    if(location.hash!=='#intake')return
    history.replaceState({...history.state,inboxList:{path,status,owner,category,query:list.query,offset:list.offset}},'')
  },[path,status,owner,category,list.query,list.offset])
  if(selection)return <IntakeRow row={selection.row} people={selection.people} path={path} onClose={()=>{setSelection(null);setVersion(n=>n+1)}}
    onSaved={()=>{setSelection(null);setVersion(n=>n+1);setNotice('Изменения сохранены.')}}/>
  return <section aria-label="Обработка входящих"><div className="inbox-filters planning-fields">
    <label>Тема по оценке ИИ<select value={category} onChange={e=>{setCategory(e.target.value);list.setOffset(0)}}>
      <option value="all">Все темы</option><option value="unsorted">Без темы</option>
      {Object.entries(intakeCategories).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>Статус входящих<select value={status} onChange={e=>{setStatus(e.target.value);list.setOffset(0)}}>
      <option value="all">Все статусы</option>{Object.entries(intakeStates).map(([v,s])=><option key={v} value={v}>{s}</option>)}</select></label>
    <label>Назначение<select value={owner} onChange={e=>{setOwner(e.target.value);list.setOffset(0)}}>
      <option value="all">Все входящие</option><option value="mine">Назначенные мне</option><option value="unassigned">Без ответственного</option></select></label>
    <label>Поиск входящих<input type="search" value={list.query} onChange={e=>list.search(e.target.value)}/></label></div>
    <button type="button" className="secondary" onClick={()=>setVersion(n=>n+1)}>Обновить входящие</button>
    {list.error && <p role="alert">{list.error}</p>}
    {list.value && <><ul>{list.value.rows.map(row=><li key={row.id}><button type="button" className="intake-row-label" onClick={()=>{setNotice('');setSelection({row,people:list.value.people})}}>
        <span>{row.title}</span><small>{[row.origin?.provider==='telegram'?'Telegram':'',intakeStates[row.status],intakeCategories[row.category]||sortingStates[row.sortingState]||'Без темы'].filter(Boolean).join(' · ')}</small></button>
        {onMaterial && <OpenMaterialButton className="secondary" id={row.id} onOpen={onMaterial}>Открыть в редакторе</OpenMaterialButton>}</li>)}</ul>
      {!list.value.rows.length && <p>Входящих по этому запросу нет.</p>}
      <Pages list={list} count={list.value.rows.length}/></>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
export function IntakeTracking({organization,onMaterial,section,isWorkspaceOwner}){
  const path='/organizations/'+encodeURIComponent(organization)+'/intake-tracking'
  return ['#intake/telegram','#intake/chats'].includes(section)?<IntakeBots key={organization} path={path} isWorkspaceOwner={isWorkspaceOwner}/>:<Inbox onMaterial={onMaterial} key={organization} path={path}/>
}


function LinkedFactList({path,sources,onAttach,disabled}){
  const [revision,setRevision]=useState(0)
  const result=useList(path,revision)
  const today=todayKey()
  return <>
    {result.error && <p role="alert">{result.error}</p>}
    {!result.value && !result.error && <p role="status">Загрузка фактов…</p>}
    {result.value && (!result.value.length?<p>К материалу пока не привязаны факты поводов.</p>:
      <ul>{result.value.map(f=>{
        const attached=sources.some(s=>s.url===f.sourceUrl && s.date===f.sourceDate && s.excerpt===f.excerpt)
        const expired=f.validUntil && f.validUntil<today
        return <li key={f.eventId+'/'+f.id} className="my-2 rounded border p-2">
          <strong>{f.eventTitle}</strong><p>{kinds[f.kind]} · {states[f.state]}</p>
          <p className="whitespace-pre-wrap">{f.claim}</p>
          {f.validUntil && <p>{expired?'Срок актуальности истёк':'Актуален до'} · <time dateTime={f.validUntil}>{f.validUntil}</time></p>}
          {f.sourceUrl && <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer">Открыть источник</a>}
          {f.sourceDate && <p>Дата источника · <time dateTime={f.sourceDate}>{f.sourceDate}</time></p>}
          {f.excerpt && <blockquote className="whitespace-pre-wrap">{f.excerpt}</blockquote>}
          {f.checkedBy && <p>Подтвердил {f.checkedBy} · {new Date(f.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
          {onAttach && f.sourceUrl && f.sourceDate && f.excerpt && <button type="button" className="secondary"
            disabled={disabled || attached || sources.length>=30} onClick={()=>onAttach({
              id:crypto.randomUUID(),url:f.sourceUrl,date:f.sourceDate,excerpt:f.excerpt
            })}>{attached?'Выдержка добавлена':'Добавить выдержку в источники материала'}</button>}
        </li>
      })}</ul>)}
    <button type="button" className="secondary" onClick={()=>setRevision(n=>n+1)}>Обновить факты</button>
  </>
}

export function LinkedProductionFacts({organization,materialId,sources=[],onAttach,disabled=false}){
  const [open,setOpen]=useState(false)
  if(!organization || !materialId)return null
  const path='/organizations/'+encodeURIComponent(organization)+'/production-events/for-material/'+encodeURIComponent(materialId)
  return <details className="wide" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Факты информационных поводов</summary>
    {open && <LinkedFactList key={path} path={path} sources={sources} onAttach={onAttach} disabled={disabled}/>}
  </details>
}
