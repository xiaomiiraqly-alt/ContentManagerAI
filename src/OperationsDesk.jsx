import {productionEventLink} from './ProductionEvents'
import {useEffect,useRef,useState} from 'react'
import {ArrowDownToLine,ArrowRight,ArrowUpRight,ChevronLeft,ChevronRight,RefreshCw,Search} from 'lucide-react'
import {DeliveryState} from './DeliveryState'
import {knowledgePageUrl} from './KnowledgeSourcePicker'
import {api} from './Access'
import {organizations} from './calendar'
import './operations-desk.css'

import {AssetRights} from './AssetRights'

const sections={
  today:['На сегодня','Публикации на сегодня'],week:['На неделю','Публикации на ближайшие семь дней'],working:['В работе','Материалы в работе'],
  review:['На согласовании','Материалы на согласовании'],overdue:['Просрочено','Просроченные задачи'],noMedia:['Без медиа','Карточки без медиаматериалов'],
  events:['Инфоповоды','Новые информационные поводы за семь дней'],ideas:['Идеи мониторинга','Новые идеи за семь дней'],
  ecology:['Экодаты','Экологические даты на ближайшие 30 дней'],channels:['Каналы','Состояние каналов'],
  errors:['Проверить доставку','Ошибки и неподтверждённые отправки'],plan:['По плану','Размещения по плану на семь дней']
}
const categories=[
  {label:'Публикации',keys:['today','week','working','review']},
  {label:'Редакционные задачи',keys:['overdue','noMedia','events','ideas']},
  {label:'Календарь и размещения',keys:['ecology','channels','errors','plan']}
]
const featuredSections=['today','working','overdue']
const searchTypes={all:'Все типы',publication:'Публикации',idea:'Идеи',document:'Документы',media:'Медиаматериалы',event:'Инфоповоды'}
const searchHeadings={all:'Общий поиск',publication:'Поиск публикаций',idea:'Поиск идей',document:'Поиск документов',media:'Поиск медиаматериалов',event:'Поиск инфоповодов'}
const typeLabels={publication:'Публикация',idea:'Идея',document:'Документ',media:'Медиаматериал',event:'Инфоповод'}
const calendarDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',year:'numeric'})
const numberFormat=new Intl.NumberFormat('ru-RU')

function displayDate(value){
  if(!value)return ''
  const date=new Date(value)
  return Number.isNaN(date.valueOf())?'':calendarDate.format(date)
}

function sourceLink(value){
  if(!value)return null
  try{
    const url=new URL(value)
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password?url.href:null
  }catch{return null}
}

function useDeskQuery(path,refresh){
  const [response,setResponse]=useState(null)
  useEffect(()=>{
    if(!path)return
    let active=true
    api(path).then(data=>{if(active)setResponse({path,refresh,data})})
      .catch(error=>{if(active)setResponse({path,refresh,error})})
    return ()=>{active=false}
  },[path,refresh])
  const current=response?.path===path && response.refresh===refresh?response:null
  return {data:current?.data,error:current?.error,loading:Boolean(path && !current),previous:response?.data,previousPath:response?.path}
}

function PageNav({page,hasMore,select}){
  if(!page && !hasMore)return null
  return <nav className="desk-pages" aria-label="Страницы списка">
    <button className="secondary" disabled={!page} onClick={()=>select(page-1)}><ChevronLeft size={15}/>Назад</button>
    <span>Страница {page+1}</span><button className="secondary" disabled={!hasMore} onClick={()=>select(page+1)}>Далее<ChevronRight size={15}/></button>
  </nav>
}

function ChannelCheck({id}){
  const [detail,setDetail]=useState(''),[busy,setBusy]=useState(false)
  async function check(){
    setBusy(true)
    try{setDetail((await api('/operations/channels/'+encodeURIComponent(id)+'/check','POST',{})).detail)}
    catch(cause){setDetail(cause.message)}finally{setBusy(false)}
  }
  return <div><button className="secondary" disabled={busy} onClick={check}>{busy?'Проверяем…':'Проверить подключение и права'}</button>
    {detail && <p role="status">{detail}</p>}</div>
}
function DeskRows({organizationNames,rows,onMaterial,searching}){
  const [opening,setOpening]=useState(''),[error,setError]=useState('')
  async function open(id){
    if(opening)return
    setOpening(id);setError('')
    try{await onMaterial(id)}catch(e){setError(e.message)}finally{setOpening('')}
  }
  return <>{error && <p role="alert">{error}</p>}
    <ul className="desk-rows">{rows.map(row=>{
      const external=sourceLink(row.sourceUrl),date=displayDate(row.date)
      const title=row.title || 'Без заголовка'
      let action=<strong>{title}</strong>
      if(row.eventId)action=<a className="desk-open" href={productionEventLink(row.org,row.eventId,row.legacyEvent)}>{title}<ArrowRight size={16} aria-hidden="true"/></a>
      else if(row.materialId && ['event','task'].includes(row.kind))action=<><strong>{title}</strong>
        <button type="button" className="desk-open" disabled={Boolean(opening)} onClick={()=>open(row.materialId)}>
          {row.kind==='event'?'Открыть связанный материал':'Открыть материал на доработку'}<span className="sr-only"> «{title}»</span><ArrowRight size={16} aria-hidden="true"/>
        </button></>
      else if(row.materialId)action=<button type="button" className="desk-open" disabled={Boolean(opening)} onClick={()=>open(row.materialId)}>
        {title}<ArrowRight size={16} aria-hidden="true"/></button>
      else if(row.knowledgeRef)action=<a className="desk-open" href={knowledgePageUrl(row.org,row.knowledgeRef)} target="_blank" rel="noopener noreferrer">
        {title} · Часть {row.knowledgeRef.page}<ArrowUpRight size={16} aria-label="Открыть часть документа"/></a>
      else if(row.assetId)action=<><strong>{title}</strong><a className="desk-open" href={'/api/assets/'+encodeURIComponent(row.assetId)+'/download'} download aria-label={'Скачать файл «'+title+'»'}>
        <ArrowDownToLine size={16} aria-hidden="true"/>Скачать файл</a></>
      else if(external)action=<a className="desk-open" href={external} target="_blank" rel="noopener noreferrer">{title}<ArrowUpRight size={16} aria-label="Открыть источник"/></a>
      return <li key={[row.org,row.type || row.kind,row.id].join('/')}><small>
        {[searching && typeLabels[row.type],organizationNames.get(row.org) || organizations[row.org] || row.org,date].filter(Boolean).join(' · ')}</small>
        {action}
        {row.eventId && row.materialId && <button type="button" className="desk-open" disabled={Boolean(opening)} onClick={()=>open(row.materialId)}>Открыть связанный материал<span className="sr-only"> «{title}»</span><ArrowRight size={16} aria-hidden="true"/></button>}
        {row.canCheck && <ChannelCheck id={row.id}/>}
        {row.kind==='delivery' && <details><summary>Детали попытки</summary><p>Номер попытки: {row.id}</p>{row.attemptTime && <p>Время попытки: {row.attemptTime} МСК</p>}</details>}
        {row.assetId && <AssetRights id={row.assetId}/>}
        {(row.snippet || row.detail) && <p><DeliveryState state={row.deliveryState}>{row.snippet || row.detail}</DeliveryState></p>}</li>
    })}</ul>
  </>
}

function QueryResult({organizationNames,result,empty,page,setPage,onMaterial,searching}){
  if(result.loading)return <p role="status" className="desk-message">Загружаем список…</p>
  if(result.error)return <p role="alert" className="desk-message">{result.error.status===403?'Нет доступа к этому разделу.':result.error.message}</p>
  if(!result.data)return null
  return <>{result.data.rows.length?<DeskRows organizationNames={organizationNames} rows={result.data.rows} onMaterial={onMaterial} searching={searching}/>:<p className="desk-message">{empty}</p>}
    <PageNav page={page} hasMore={result.data.hasMore} select={setPage}/></>
}

function Desk({userId,organizationNames,organization,onMaterial,focusSearch,initialSection,initialType}){
  const storageKey=userId?'cm.search.'+JSON.stringify([userId,organization,initialType,focusSearch]):null
  const [saved]=useState(()=>{
    try{return JSON.parse(sessionStorage.getItem(storageKey))||{}}catch{return {}}
  })
  const allowedScope=organization==='all' && organizationNames.has(saved.scope)?saved.scope:organization
  const [scope,setScope]=useState(allowedScope),[section,setSection]=useState(Object.hasOwn(sections,initialSection)?initialSection:'today'),[page,setPage]=useState(0)
  const [term,setTerm]=useState(String(saved.term||'').slice(0,160)),[query,setQuery]=useState(String(saved.query||'').slice(0,160))
  const [type,setType]=useState(Object.hasOwn(searchTypes,saved.type)?saved.type:Object.hasOwn(searchTypes,initialType)?initialType:'all')
  const [searchPage,setSearchPage]=useState(Number.isInteger(saved.searchPage)?Math.max(0,Math.min(10000,saved.searchPage)):0)
  useEffect(()=>{
    try{if(storageKey)sessionStorage.setItem(storageKey,JSON.stringify({scope,term,query,type,searchPage}))}catch{/* Storage is optional. */}
  },[storageKey,scope,term,query,type,searchPage])
  const [revision,setRevision]=useState(0)
  const [openSearch,setOpenSearch]=useState(focusSearch || Boolean(saved.query))
  const inputRef=useRef(null),detailsRef=useRef(null)
  const overviewPath='/operations/overview?'+new URLSearchParams({organization:scope,section,page})
  const searchPath=query?'/search?'+new URLSearchParams({organization:scope,q:query,type,page:searchPage}):null
  const overview=useDeskQuery(focusSearch?null:overviewPath,revision),found=useDeskQuery(searchPath,revision)
  const sameScope=overview.previousPath && new URLSearchParams(overview.previousPath.split('?')[1]).get('organization')===scope
  const snapshot=overview.data || (sameScope && !overview.error?overview.previous:null)
  useEffect(()=>{
    if(openSearch)inputRef.current?.focus({preventScroll:true})
  },[openSearch])
  function choose(key,focusList=true){
    setSection(key);setPage(0)
    if(!focusList)return
    detailsRef.current?.focus({preventScroll:true})
    if(window.matchMedia('(max-width: 760px)').matches)detailsRef.current?.scrollIntoView({block:'start'})
  }
  function changeScope(org){
    setScope(org);setPage(0);setSearchPage(0);setSection('plan')
  }
  function submit(e){
    e.preventDefault()
    if(!term.trim()){inputRef.current?.focus();return}
    setSearchPage(0);setQuery(term.trim())
    if(term.trim()===query)setRevision(n=>n+1)
  }
  const scopeLabel=scope==='all'?'Все доступные организации':organizationNames.get(scope) || organizations[scope] || scope
  const clearScope=organization==='all' && scope!=='all'
  function countFor(key){
    const count=snapshot?.counts?.[key]
    return count==null?<><span aria-hidden="true">—</span><span className="sr-only">Нет данных</span></>:numberFormat.format(count)
  }
  function resetFilters(){
    if(clearScope)setScope('all')
    setType('all');setPage(0);setSearchPage(0)
  }
  return <main className="shell page desk-page">
    <header className="page-heading desk-heading"><div><h1>{focusSearch?searchHeadings[type]:'Рабочий обзор'}</h1>
      <p>{scopeLabel}{snapshot?.today && <> · <time dateTime={snapshot.today}>{displayDate(snapshot.today)}</time></>}</p>
    </div><div className="desk-tools">
      {!focusSearch && <button className="secondary" aria-expanded={openSearch} aria-controls="desk-search-form" onClick={()=>{
        if(openSearch){setQuery('');setTerm('');setSearchPage(0)}
        setOpenSearch(!openSearch)
      }}><Search size={16} aria-hidden="true"/>Поиск</button>}
      <button className="secondary desk-refresh" onClick={()=>setRevision(n=>n+1)}><RefreshCw size={15} aria-hidden="true"/>Обновить</button>
    </div></header>
    {organization==='all' && scope!=='all' && <button className="desk-return" onClick={()=>changeScope('all')}>Все организации</button>}
    <form id="desk-search-form" className="desk-search" hidden={!openSearch} role="search" aria-label="Общий поиск" onSubmit={submit}>
      <label className="desk-query"><Search size={18} aria-hidden="true"/><span className="sr-only">Поисковый запрос</span>
        <input ref={inputRef} id="global-search-query" type="search" value={term} maxLength={160} required autoComplete="off"
          placeholder="Название, тема или фрагмент текста" onChange={e=>setTerm(e.target.value)}/></label>
      <label><span className="sr-only">Тип результата</span><select value={type} onChange={e=>{setType(e.target.value);setSearchPage(0)}}>
        {Object.entries(searchTypes).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <button className="primary" type="submit">Найти</button>
    </form>
    {query?<section className="desk-panel desk-results" aria-labelledby="desk-found">
      <div className="desk-panel-head"><h2 id="desk-found">Результаты по запросу «{query}»</h2>
        <button className="desk-return" onClick={()=>{setTerm('');setQuery('');setSearchPage(0);inputRef.current?.focus()}}>Закрыть результаты</button></div>
      <QueryResult organizationNames={organizationNames} result={found} empty={<>Совпадений нет. {scopeLabel} · {searchTypes[type]}. {(clearScope || type!=='all') && <button className="desk-return" onClick={resetFilters}>Сбросить фильтр</button>}</>} page={searchPage} setPage={setSearchPage} onMaterial={onMaterial} searching/>
    </section>:focusSearch?<p className="desk-message">Введите название или фрагмент текста для поиска в доступных материалах.</p>:<>
      <div className="desk-totals" role="group" aria-label="Сводка по материалам">
        {featuredSections.map(key=><button key={key} type="button" className="desk-total" aria-pressed={section===key}
          aria-controls="desk-list" onClick={()=>choose(key)}>
          <span>{sections[key][0]}</span><strong>{countFor(key)}</strong>
        </button>)}
      </div>
      <div className="desk-layout">
      <div className="desk-index">
        {categories.map(group=><section className="desk-group" key={group.label} aria-label={group.label}><h2>{group.label}</h2>
          <div>{group.keys.filter(key=>!featuredSections.includes(key)).map(key=><button type="button" key={key} className="desk-index-item"
            aria-pressed={section===key} aria-controls="desk-list" onClick={()=>choose(key)}>
            <span>{sections[key][0]}</span><strong>{countFor(key)}</strong>
          </button>)}</div></section>)}
      </div>
      <section id="desk-list" className="desk-panel desk-list" aria-labelledby="desk-list-heading">
        <label className="desk-mobile-index">Раздел обзора<select value={section} aria-controls="desk-list-heading" onChange={event=>choose(event.target.value,false)}>
          {categories.map(group=><optgroup key={group.label} label={group.label}>{group.keys.map(key=>
            <option key={key} value={key}>{sections[key][0]}{snapshot?.counts?.[key]!=null && ' · '+numberFormat.format(snapshot.counts[key])}</option>)}</optgroup>)}
        </select></label>
        <div className="desk-panel-head"><h2 ref={detailsRef} tabIndex={-1} id="desk-list-heading">{sections[section][1]}</h2></div>
        <QueryResult organizationNames={organizationNames} result={overview} empty={<>Записей пока нет. {clearScope && <button className="desk-return" onClick={resetFilters}>Сбросить фильтр</button>}</>} page={page} setPage={setPage} onMaterial={onMaterial}/>
      </section>
      {snapshot?.organizationStats?.length>0 && <section className="desk-panel desk-org-plan"><div className="desk-panel-head"><h2>План по организациям</h2></div>
        <ul className="desk-orgs">{snapshot.organizationStats.map(row=><li key={row.org}><button type="button" onClick={()=>{changeScope(row.org);choose('plan')}}>
          <span>{organizationNames.get(row.org) || organizations[row.org] || row.org}</span><span>{row.fulfilled} из {row.planned} размещений <ArrowRight size={14}/></span>
        </button></li>)}</ul>
      </section>}
      </div></>}
  </main>
}

export function OperationsDesk({userId,organizationNames,organization='all',onMaterial,focusSearch=false,initialSection='today',initialType='all'}){
  return <Desk userId={userId} organizationNames={organizationNames} key={[organization,initialSection,initialType,focusSearch].join('/')} organization={organization} onMaterial={onMaterial} focusSearch={focusSearch} initialSection={initialSection} initialType={initialType}/>
}
