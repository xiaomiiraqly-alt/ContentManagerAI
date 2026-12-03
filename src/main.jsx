import {CalendarContext,useCalendarContext,GroupedCalendarList} from './CalendarContext'
import {CalendarBatch} from './CalendarBatch'
import {MediaLibrary} from './MediaLibrary'
import {PlannerNavigation} from './PlannerNavigation'
import {JobOverview} from './JobOverview'
import {ProductionEvents,IntakeTracking,parseEventLocation} from './ProductionEvents'
import {MaterialNotifications} from './MaterialNotifications'
import {CalendarMove} from './CalendarMove'
import {revealWorkspaceTarget} from './WorkspaceMenu'
import {KnowledgeDocuments} from './KnowledgeDocuments'
import {OperationsDesk} from './OperationsDesk'
import WeeklySeries from './WeeklySeries'
import ContentMatrix from './ContentMatrix'
import EcologyCalendar from './EcologyCalendar'
import {useRevisionTasks} from './RevisionTasks'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Archive, CalendarDays, ChevronLeft, ChevronRight, Clock3, GripVertical, Image as ImageIcon, Lightbulb, Plus, Search, SlidersHorizontal } from 'lucide-react'
import '@fontsource-variable/inter'
import './style.css'
import Editor from './Editor'
import QuickIntake from './QuickIntake'
import {useMaterialWindow} from './useMaterialWindow'
import { readRecovery } from './editor-recovery'
import { Access, api } from './Access'
import Analytics from './Analytics.jsx'
import {TemplateLibrary} from './TemplateLibrary'
import {IdeaRegister} from './IdeaRegister'
import OrganizationSettings from './OrganizationSettings'
import { materialFormats, postPlatforms } from './editor-data'
import {channelNames,calendarEditions} from './channel-address'
import './planner.css'
import './controls.css'
import { addDays, calendarDays, dateFromKey, examplePosts, firstOfMonth, formatDay, keyFromDate, organizations, periodLabel, platforms, statuses, todayKey, weekdays } from './calendar'

function reviewReasons(post) {
  const reasons=[]
  const pending=post.facts?.filter(fact=>!fact.verified).length ?? 0
  if(pending) reasons.push('Фактов для сверки: '+pending)
  if(post.sourceConflict?.trim()) reasons.push('Расхождение источников')
  return reasons
}
function PostCard({ post, context, organizationName, channels, onEdit, onDrag, onEnd, movable }) {
  const selected=postPlatforms(post)
  const names={...platforms,...channelNames(channels,post.organization,platforms)}
  const confirmed=new Set(channels.filter(channel=>channel.org_id===post.organization && post.placed?.includes(channel.id)).map(channel=>channel.platform))
  const partial=confirmed.size>0 && confirmed.size<selected.length
  return (
    <button type="button" className="post w-full text-left" data-network={selected[0]} draggable={movable}
      onDragStart={(event) => onDrag(event, post.id)} onDragEnd={onEnd}
      onClick={() => onEdit(post)} title={post.title} aria-label={`Открыть пост «${post.title}»`} aria-describedby={[`post-org-${post.id}`,partial && `placements-${post.id}`].filter(Boolean).join(' ')}>
      <span className="flex items-center justify-between gap-1">
        <span className="flex flex-wrap gap-1">{selected.map(key=><span className={`platform ${key}`} key={key}>{names[key]}{confirmed.has(key) && <span aria-hidden="true"> ✓</span>}</span>)}</span>
        {movable && <GripVertical size={14} className="grip shrink-0" aria-hidden="true" />}
      </span>
      <span className="post-title">{post.title}</span>
      <CalendarContext value={context}/>
      {post.seriesTitle && <small className="block">Серия · {post.seriesTitle}{post.sequencePart && ' · '+post.sequencePart}</small>}
      {post.seriesAssigneeLogin && <small className="block">Ответственный · {post.seriesAssigneeLogin}</small>}
      {post.eventTitle && <small className="block">Повод · {post.eventTitle}</small>}
      {post.planningLocked && <small className="block text-xs text-slate-600">Закреплено от автопланирования</small>}
      {reviewReasons(post).map(reason=><small className="block text-amber-800" key={reason}>{reason}</small>)}
      {post.intake && (!post.body?.trim() || !post.eventDate) && <small className="block text-amber-800">Уточнить: {[!post.body?.trim() && 'подробности',!post.eventDate && 'дату события'].filter(Boolean).join(', ')}</small>}
      <span id={`post-org-${post.id}`} className="block truncate text-xs text-slate-600" title={organizationName}>{organizationName}</span>
      {post.tag && <span className="tag" title={post.tag}>{post.tag}</span>}
      {partial && <span id={`placements-${post.id}`} className="block text-xs text-slate-600">Ожидает размещения: {selected.filter(key=>!confirmed.has(key)).map(key=>names[key]||key).join(', ')}</span>}
      <span className="post-meta">
        <span className="status"><i className={post.status} />{statuses[post.status]}</span>
        {post.image && <span role="img" aria-label="Прикреплено изображение" title="Прикреплено изображение"><ImageIcon size={13} aria-hidden="true"/></span>}
        {post.date && post.time && <span className="time"><Clock3 size={11} aria-hidden="true" />{post.time}</span>}
      </span>
    </button>
  )
}

function ProductionPage({route,organization,organizations,onMaterial,eventLocation}){
  const [selected,setSelected]=useState('')
  if(eventLocation?.invalid)return <main className="shell page"><h1>Банк инфоповодов</h1><p role="alert">Адрес повода или организация недоступны.</p><a href="#events">К списку поводов</a></main>
  const id=eventLocation?.org ?? (organization==='all'?(organizations.find(org=>org.id===selected) ?? organizations[0])?.id:organization)
  const intake=route==='#intake'
  return <main className="shell page resource-page"><h1>{intake?'Входящие материалы':'Банк инфоповодов'}</h1>
    {organization==='all' && !eventLocation && <label className="planning-scope">Организация<select value={id ?? ''} onChange={e=>setSelected(e.target.value)}>
      {organizations.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}
    </select></label>}
    {id && (intake?<IntakeTracking organization={id} onMaterial={onMaterial}/>:<ProductionEvents organization={id} eventId={eventLocation?.eventId} legacy={eventLocation?.legacy} onMaterial={onMaterial}/>)}
  </main>
}

function App({ workspace: initialWorkspace, initialPosts, logout }) {
  const [workspace,setWorkspace]=useState(initialWorkspace)
  const templateSaved=row=>setWorkspace(previous=>({...previous,templates:[...previous.templates.filter(t=>t.org_id!==row.org_id || t.platform!==row.platform || t.scope!==row.scope),row]}))
  const [section,setSection]=useState(location.hash)
  const [route,targetSection='']=section.split('/')
  const eventLocation=parseEventLocation(section,workspace.organizations)
  const showDesk=route==='#overview' || route==='#search'
  useEffect(()=>{if(!showDesk && route!=='#events' && targetSection)revealWorkspaceTarget(targetSection)},[route,targetSection,showDesk])
  const showAnalytics=route === "#analytics"
  const [today,setToday] = useState(todayKey)
  useEffect(() => {
    let timer
    function updateDate() {
      clearTimeout(timer)
      const now=new Date()
      const current=todayKey(now)
      setToday(current)
      const midnight=Date.parse(current+'T00:00:00+03:00')+86400000
      timer=setTimeout(updateDate,midnight-now.getTime())
    }
    updateDate()
    document.addEventListener('visibilitychange',updateDate)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',updateDate)
    }
  },[])
  const {tasks,error:taskError}=useRevisionTasks()
  const myTasks=tasks.filter(task=>task.assignee===workspace.user.id)
  const [posts, setPosts] = useState(initialPosts)
  const calendarContext=useCalendarContext(posts)
  const organizationKey='contentmanager.organization.'+workspace.user.id
  const [organization,setOrganization]=useState(()=>{
    try{
      const saved=sessionStorage.getItem(organizationKey)
      return workspace.organizations.some(org=>org.id===saved)?saved:'all'
    }catch{return 'all'}
  })
  const calendarKey='contentmanager.calendar.'+workspace.user.id+'.'
  function restoredCalendar(org){
    const defaults={anchor:dateFromKey(today),view:'week',platform:'all',showDeadlines:false,
      query:'',needsVerification:false,rubric:'',format:'',status:'',assignee:'',groupBy:''}
    try{
      const saved=JSON.parse(sessionStorage.getItem(calendarKey+org))
      if(!saved)return defaults
      const day=typeof saved.anchor==='string' && /^\d{4}-\d{2}-\d{2}$/.test(saved.anchor)?dateFromKey(saved.anchor):null
      if(day && Number.isFinite(day.getTime()) && keyFromDate(day)===saved.anchor)defaults.anchor=day
      if(['week','list','day','month'].includes(saved.view))defaults.view=saved.view
      if(workspace.channels.some(c=>(org==='all' || c.org_id===org) && c.platform===saved.platform))defaults.platform=saved.platform
      if(Object.hasOwn(statuses,saved.status))defaults.status=saved.status
      for(const field of ['query','rubric','format','assignee','groupBy'])if(typeof saved[field]==='string')defaults[field]=saved[field]
      defaults.needsVerification=saved.needsVerification===true
      defaults.showDeadlines=saved.showDeadlines===true
    }catch{/* Start with the default calendar when storage is unavailable. */}
    return defaults
  }
  const [calendar,setCalendar]=useState(()=>restoredCalendar(organization))
  const {anchor,view,platform,showDeadlines,query,needsVerification,rubric,format,status}=calendar
  const fieldSetter=field=>value=>setCalendar(previous=>({...previous,
    [field]:typeof value==='function'?value(previous[field]):value}))
  const setAnchor=fieldSetter('anchor'),setView=fieldSetter('view'),setPlatform=fieldSetter('platform')
  const setShowDeadlines=fieldSetter('showDeadlines'),setQuery=fieldSetter('query'),setNeedsVerification=fieldSetter('needsVerification')
  const setRubric=fieldSetter('rubric'),setFormat=fieldSetter('format'),setStatus=fieldSetter('status')
  useEffect(()=>{
    try{sessionStorage.setItem(calendarKey+organization,JSON.stringify({...calendar,anchor:keyFromDate(calendar.anchor)}))}
    catch{/* Keep working with the in-memory filters. */}
  },[calendar,calendarKey,organization])
  function chooseOrganization(id){
    if(id!==organization)setCalendar(restoredCalendar(id))
    setOrganization(id)
    try{sessionStorage.setItem(organizationKey,id)}catch{/* The choice still applies in this view. */}
  }
  const [recovery, setRecovery] = useState(() => readRecovery(workspace, initialPosts))
  const [editor, setEditor] = useState(recovery?.post ?? null)
  useEffect(() => { if (!editor) setRecovery(null) }, [editor])
  const [dragged, setDragged] = useState('')
  const [target, setTarget] = useState(null)
  const [notice, setNotice] = useState('')
  const [storageError, setStorageError] = useState(false)
  const days = calendarDays(anchor, view)
  const firstVisible=keyFromDate(days[0]),lastVisible=keyFromDate(days[days.length-1])
  const isCalendar=!['#overview','#search','#media','#jobs','#events','#intake','#notifications','#knowledge','#templates','#settings','#analytics'].includes(route)
  const postWindow=useMaterialWindow({org:organization,from:firstVisible,to:lastVisible,q:query.trim(),platform,rubric,status,format,
    analytics:showAnalytics,active:isCalendar||showAnalytics,posts,setPosts})
  const organizationPosts = posts.filter((post) => organization === 'all' || organization === post.organization || (post.organization === 'both' && ['parks','ministry'].includes(organization)))
  const rubrics=[...new Set([...workspace.rubrics.filter(row=>row.state==='active' && (organization==='all' || row.org_id===organization)).map(row=>row.name),
    ...organizationPosts.map(post=>post.tag).filter(Boolean)])]
  const search=query.trim().toLocaleLowerCase('ru')
  const filterCount=[calendar.assignee,needsVerification,rubric,status,format,platform!=='all'].filter(Boolean).length
  const hasFilters=Boolean(filterCount || search)
  const [filtersOpen,setFiltersOpen]=useState(false)
  const scroller=useRef(null)
  function scrollToDay(date){
    const grid=scroller.current
    const cell=grid?.querySelector('[data-day="'+date+'"]')
    if(cell)grid.scrollLeft+=cell.getBoundingClientRect().left-grid.getBoundingClientRect().left
  }
  const anchorDay=keyFromDate(anchor)
  useEffect(()=>{
    const grid=scroller.current
    if(grid && view==='week' && grid.scrollWidth>grid.clientWidth)scrollToDay(anchorDay)
  },[isCalendar,view,anchorDay])
  const filtered = organizationPosts.filter(post =>
    (!needsVerification || reviewReasons(post).length>0) &&
    (!search || [post.title,post.body,post.tag,post.hashtags,...postPlatforms(post).map(key=>post.versions?.[key])]
      .some(value=>value?.toLocaleLowerCase('ru').includes(search))) &&
    (platform === 'all' || postPlatforms(post).includes(platform)) &&
    (!rubric || post.tag===rubric) && (!status || post.status===status) &&
    (!calendar.assignee || calendarContext[post.id]?.people.includes(calendar.assignee) || post.seriesAssigneeLogin===calendar.assignee || tasks.some(t=>t.material_id===post.id && t.login===calendar.assignee)) &&
    (!format || (post.format || 'none')===format))
  const milestones=new Map()
  if(showDeadlines) {
    for(const post of filtered) {
      for(const [field,label] of [['preparationDue','Подготовка'],['approvalDue','Согласование'],['eventDate','Событие']]) {
        const date=post[field]
        if(!date) continue
        if(!milestones.has(date)) milestones.set(date,[])
        milestones.get(date).push({post,field,label})
      }
    }
  }
  const calendarRows=filtered.flatMap(post=>calendarEditions(post,platform))
  const scheduled = calendarRows.filter((post) => post.date)
  const otherDates=search ? scheduled.filter(post=>post.date<firstVisible || post.date>lastVisible)
    .sort((a,b)=>a.date.localeCompare(b.date) || (a.time||'').localeCompare(b.time||'')) : []
  const ideas = calendarRows.filter((post) => !post.date)
  const count = scheduled.filter((post) => days.some((day) =>
    keyFromDate(day) === post.date && (view === 'week' || day.getUTCMonth() === anchor.getUTCMonth()))).length
  const postCount = new Intl.PluralRules('ru').select(count)
  const exampleCount = posts.filter((post) => post.id.startsWith('example-')).length

  useEffect(() => {
    function navigate() { setSection(location.hash) }
    function searchShortcut(event){
      if((event.ctrlKey||event.metaKey) && event.key.toLowerCase()==='k' && !document.querySelector('[role=dialog],dialog[open]')){
        event.preventDefault()
        if(location.hash==='#search')document.getElementById('global-search-query')?.focus()
        else location.hash='#search'
      }
    }
    window.addEventListener('hashchange',navigate)
    window.addEventListener('keydown',searchShortcut)
    return ()=>{window.removeEventListener('hashchange',navigate);window.removeEventListener('keydown',searchShortcut)}
  }, [])



  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timeout)
  }, [notice])

  async function openMaterial(id){
    try{
      const current=await api('/posts/'+encodeURIComponent(id))
      setPosts(items=>[...items.filter(post=>post.id!==current.id),current])
      setEditor(current)
    }catch(error){setNotice(error.message)}
  }

  function createPost(date = '') {
    const preferred=platform==='all'?'telegram':platform
    const channels=workspace.channels.filter(channel=>organization==='all'||channel.org_id===organization)
    const selected=channels.find(channel=>channel.platform===preferred) ?? channels[0]
    setEditor({ title: '', body: '', tag: '', date, time: '', status: 'draft',
      organization: selected?.org_id ?? (organization==='all'?workspace.organizations[0].id:organization),
      platforms: selected?[selected.platform]:[] })
  }

  async function savePost(post, background = false, saveRequestId) {
    const saved = { ...post, id: post.id || crypto.randomUUID() }
    const result = await api('/posts/' + saved.id, 'PUT', saveRequestId ? {...saved, saveRequestId} : saved)
    if(saveRequestId)saved.lastEditorSaveId=saveRequestId
    saved.placed = []
    saved.revision = result.revision
    setPosts(items => items.some(item => item.id === saved.id) ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved])
    if (background) return saved
    if (saved.date) setAnchor(dateFromKey(saved.date))
    setEditor(null)
    setNotice(saved.date ? 'Пост сохранён в календаре' : 'Пост сохранён в банке идей')
    return saved
  }

  function finishDrag() {
    setDragged('')
    setTarget(null)
  }

  function startDrag(event, id) {
    event.dataTransfer.setData('text/plain', id)
    event.dataTransfer.effectAllowed = 'move'
    setDragged(id)
  }

  function dropZone(date) {
    return {
      onDragOver: (event) => {
        if (!dragged) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setTarget(date)
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTarget((value) => value === date ? null : value)
      },
      onDrop: async (event) => {
        event.preventDefault()
        const id = event.dataTransfer.getData('text/plain')
        const post = posts.find((item) => item.id === id)
        if (dragged === id && post && post.date !== date) {
          try{await moveCalendarPost(post,date)}catch(error){setNotice(error.message)}
        }
        finishDrag()
      },
    }
  }

  function canMove(post){
    if(post.calendarOriginal)return false
    return post.status!=='published' && !post.placed?.length &&
      workspace.organizations.some(org=>org.id===post.organization && ['editor','approver','admin'].includes(org.role))
  }

  async function moveCalendarPost(post,date){
    const returnToDraft=post.status==='ready'
    if(returnToDraft && !window.confirm('Перенести материал и вернуть его в черновики? Перед публикацией снова отметьте его как готовый.'))return false
    const path='/posts/'+post.id
    let updated
    try{
      updated=await api(path+'/calendar-date','PUT',{revision:post.revision,date,returnToDraft})
      if(updated?.id!==post.id)throw new Error('Сервер не подтвердил перенос.')
    }catch(error){
      const uncertain=!error.status || error.status>=500
      if(!uncertain && error.status!==409)throw error
      try{
        updated=await api(path)
        if(updated?.id!==post.id)throw new Error()
      }catch{
        if(!uncertain)throw error
        throw new Error('Не удалось проверить результат переноса. Обновите календарь после восстановления связи.')
      }
      setPosts(items=>items.map(item=>item.id===updated.id && item.revision<=updated.revision?updated:item))
      if(!uncertain)throw error
      if(updated.date!==date)throw new Error('Запрошенная дата не подтверждена. В календаре показана сохранённая версия.')
      setNotice(date?'На сервере подтверждена выбранная дата':'На сервере подтверждён возврат в банк идей')
      return true
    }
    setPosts(items=>items.map(item=>item.id===updated.id && item.revision<=updated.revision?updated:item))
    setNotice(date?'Дата публикации изменена':'Материал возвращён в банк идей')
    return true
  }

  function movePeriod(direction) {
    setAnchor((date) => view === 'day' ? addDays(date,direction) : view === 'week' ? addDays(date, direction * 7) : firstOfMonth(date, direction))
  }

  const organizationNames=new Map(workspace.organizations.map(org=>[org.id,org.name]))
  const card = (post) => <PostCard key={post.id+'/'+post.date+'/'+post.time} context={calendarContext[post.id]} post={post} channels={workspace.channels} organizationName={organizationNames.get(post.organization) || (post.organization==='both'?'Обе организации':post.organization)} movable={canMove(post)} onEdit={item=>setEditor(item.calendarOriginal||item)} onDrag={startDrag} onEnd={finishDrag} />

  return (
    <div className="planner-app">
      <PlannerNavigation workspace={workspace} section={section} organization={eventLocation?.org ?? organization} logout={logout}
        onOrganization={next=>{if(eventLocation)location.hash='#events'; chooseOrganization(next)}}/>
      <div className="planner-content">
      {route==='#media' ? <MediaLibrary organization={organization} organizations={workspace.organizations} onMaterial={openMaterial}/> :
       route==='#jobs' ? <JobOverview organization={organization} organizations={workspace.organizations} onMaterial={openMaterial}/> :
       route==='#events' || route==='#intake' ? <ProductionPage route={route} eventLocation={eventLocation} organization={organization} organizations={workspace.organizations} onMaterial={openMaterial}/> :
       route==='#notifications' ? <main className="shell page resource-page"><MaterialNotifications key={organization} organization={organization} onMaterial={openMaterial}/></main> :
       route==='#knowledge' || section==='#search/document' ? <main className="shell page knowledge-page"><header className="page-heading"><h1>База знаний</h1></header>
        <KnowledgeDocuments organization={organization} organizations={workspace.organizations}/></main> : route==='#templates' ? <TemplateLibrary workspace={workspace} organization={organization} onSaved={templateSaved}/> : showDesk ? <OperationsDesk userId={workspace.user.id} organizationNames={organizationNames} key={section+'/'+organization} initialType={route==='#search'?targetSection:undefined} initialSection={route==='#overview'?targetSection:undefined} organization={organization} focusSearch={route==='#search'} onMaterial={openMaterial}/> : route === '#settings' ? <OrganizationSettings logout={logout} targetSection={targetSection} onCreated={({organization:added,channels,rubrics})=>{
        setWorkspace(old=>({...old,organizations:[...old.organizations.filter(org=>org.id!==added.id),added],
          channels:[...old.channels.filter(channel=>channel.org_id!==added.id),...channels],
          rubrics:[...old.rubrics.filter(row=>row.org_id!==added.id),...rubrics]}))
        chooseOrganization(added.id);setPlatform('all')
      }} onReuse={async id=>{
        await openMaterial(id)
      }} workspace={workspace} selected={organization} onSaved={(group,result)=>
        setWorkspace(old=>({...old,[group]:old[group].some(item=>item.id===result.id)
          ?old[group].map(item=>item.id===result.id?{...item,...result}:item):[...old[group],result]}))} /> : showAnalytics ? postWindow.busy||postWindow.error ? <main className="shell page"><h1>Аналитика</h1>{postWindow.error?<><p role="alert">{postWindow.error}</p><button onClick={postWindow.refresh}>Повторить загрузку</button></>:<p role="status">Загружаем данные отчёта…</p>}</main> : <Analytics organization={organization} organizationLabel={organization==='all'?'Все организации':organizationNames.get(organization) || organization} posts={organizationPosts} /> : <main className="shell page calendar-page">
        <div className="page-heading calendar-heading">
          <div>
            <h1>Контент-план</h1>
            <p className="calendar-scope">{organization==='all' ? 'Все организации' : organizationNames.get(organization) || organization}</p>
          </div>
          <button type="button" className="primary" onClick={() => createPost()}><Plus size={17} aria-hidden="true" />Новый пост</button>
        </div>
        <div className="calendar-searchbar">
          <label className="calendar-query"><Search size={17} aria-hidden="true"/>
            <input type="search" aria-label="Поиск по материалам" placeholder="Поиск по материалам" value={query} onChange={e=>setQuery(e.target.value)}/>
          </label>
          <button type="button" className="filter-toggle" aria-controls="calendar-filters" aria-expanded={filtersOpen}
            onClick={()=>setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={16} aria-hidden="true"/>Фильтры{filterCount>0 && <span>{filterCount}</span>}</button>
        </div>
        <div id="calendar-filters" className="calendar-filters" hidden={!filtersOpen} role="group" aria-label="Фильтры контент-плана">
          <div className="filter-options">
          <button type="button" className="filter" aria-pressed={showDeadlines} onClick={()=>setShowDeadlines(value=>!value)}>События и сроки</button>
          <button className="filter" type="button" aria-pressed={platform === 'all'} onClick={() => setPlatform('all')}>Все площадки</button>
          {Object.entries(channelNames(workspace.channels,organization,platforms)).map(([key, label]) => (
            <button key={key} className="filter" type="button" aria-pressed={platform === key} onClick={() => setPlatform(key)}>
              <i className={key} />{label}
            </button>
          ))}
          <select className="filter" aria-label="Фильтр по рубрике" value={rubric} onChange={event=>setRubric(event.target.value)}>
            <option value="">Все рубрики</option>{rubrics.map(tag=><option key={tag}>{tag}</option>)}
          </select>
          <button type="button" className="filter" aria-pressed={needsVerification}
            onClick={()=>setNeedsVerification(previous=>!previous)}>Требуют сверки</button>
          <select className="filter" aria-label="Фильтр по статусу" value={status} onChange={event=>setStatus(event.target.value)}>
            <option value="">Все статусы</option>{Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
          <select className="filter" aria-label="Фильтр по формату" value={format} onChange={event=>setFormat(event.target.value)}>
            <option value="">Все форматы</option><option value="none">Без формата</option>
            {[...new Set([...materialFormats,...posts.map(post=>post.format).filter(Boolean)])].map(value=><option key={value}>{value}</option>)}
          </select>
          {hasFilters && <button className="filter" type="button" onClick={()=>{
            setQuery('');setPlatform('all');setRubric('');setStatus('');setFormat('');setNeedsVerification(false);fieldSetter('assignee')('')
          }}>Сбросить фильтры</button>}
        </div>
        <div className="filter-selects"><label>Фильтр по исполнителю<select value={calendar.assignee} onChange={e=>fieldSetter('assignee')(e.target.value)}>
          <option value="">Все исполнители</option>{[...new Set([...Object.values(calendarContext).flatMap(c=>c.people),...posts.map(p=>p.seriesAssigneeLogin),...tasks.map(t=>t.login)].filter(Boolean))].sort().map(name=><option key={name}>{name}</option>)}</select></label>
          <label>Группировка карточек<select value={calendar.groupBy} onChange={e=>fieldSetter('groupBy')(e.target.value)}>
            <option value="">По дате</option><option value="org">По организациям</option><option value="platform">По площадкам</option></select></label></div>
        </div>
        {postWindow.error && <div role="alert">{postWindow.error} <button onClick={postWindow.refresh}>Повторить загрузку</button></div>}
        {postWindow.busy && <p role="status">Загружаем материалы…</p>}
        {Object.keys(postWindow.more).filter(scope=>postWindow.more[scope]).map(scope=><button type="button" disabled={postWindow.busy} key={scope} onClick={()=>postWindow.load(scope)}>
          {scope==='bank'?'Ещё идеи':scope==='search'?'Ещё совпадения':'Ещё материалы периода'}</button>)}
        {otherDates.length>0 && <section className="analysis-panel mb-3" aria-label="Совпадения в других периодах">
          <h2>В других периодах · {otherDates.length}</h2>
          <ul className="max-h-60 overflow-auto">{otherDates.map(post=><li key={post.id}>
            <button type="button" className="w-full rounded px-2 py-2 text-left hover:bg-slate-50"
              onClick={()=>{setAnchor(dateFromKey(post.date));setView('week')}}>
              <time dateTime={post.date}>{formatDay(dateFromKey(post.date))} {post.date.slice(0,4)}</time>
              {' · '}{post.title}{' · '}{organizationNames.get(post.organization)}
            </button>
          </li>)}</ul>
        </section>}
        {storageError && <p className="storage-error" role="alert">Браузер не сохранил изменения. Они доступны до закрытия страницы.</p>}
        <div className="workspace">
          <section className="calendar" aria-labelledby="period-title">
            <div className="calendar-toolbar">
              <div className="period-line">
                <h2 id="period-title" aria-live="polite">{periodLabel(days, anchor, view)}</h2>
                <div className="period-step">
                  <button className="icon-button" aria-label="Предыдущий период" onClick={() => movePeriod(-1)}><ChevronLeft size={17}/></button>
                  <button className="icon-button" aria-label="Следующий период" onClick={() => movePeriod(1)}><ChevronRight size={17}/></button>
                </div>
              </div>
              <div className="period-actions">
                <button className="today" onClick={() => setAnchor(dateFromKey(todayKey()))}>Сегодня</button>
                <label className="pick-date" title="Перейти к дате"><CalendarDays size={17} aria-hidden="true"/>
                  <input type="date" aria-label="Перейти к дате" value={anchorDay} onChange={event=>{
                    const value=event.target.value
                    if(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))setAnchor(dateFromKey(value))
                  }}/>
                </label>
              </div>
              <div className="segmented flex" aria-label="Вид календаря">
                <button aria-pressed={view === 'day'} onClick={() => setView('day')}>День</button>
                <button aria-pressed={view === 'list'} onClick={() => setView('list')}>Список</button>
                <button aria-pressed={view === 'week'} onClick={() => setView('week')}>Неделя</button>
                <button aria-pressed={view === 'month'} onClick={() => setView('month')}>Месяц</button>
              </div>
            </div>
            {view==='week' && <nav className="week-dates" aria-label="Перейти к дню недели">{days.map((day,i)=>{
              const date=keyFromDate(day)
              return <button type="button" key={date} aria-label={formatDay(day)} aria-current={date===today?'date':undefined}
                onClick={()=>scrollToDay(date)}><span>{weekdays[i]}</span><strong>{day.getUTCDate()}</strong></button>
            })}</nav>}
            <div ref={scroller} className="calendar-scroll" tabIndex={0} aria-label="Сетка календаря">
              <div className={`calendar-grid ${view}`}>
                {view==='month' && weekdays.map((day, index) =>
                  <div className={`weekday ${index > 4 ? 'weekend' : ''}`} key={day}>{day}</div>)}
                {view==='list' && calendar.groupBy?<GroupedCalendarList days={days.map(keyFromDate)} posts={scheduled} mode={calendar.groupBy}
                  organizations={workspace.organizations} card={card} milestones={milestones} open={setEditor}/>:days.map((day, index) => {
                  const date = keyFromDate(day)
                  const daily = scheduled.filter((post) => post.date === date)
                    .sort((first, second) => (first.time || '99:99').localeCompare(second.time || '99:99'))
                  const outside = view === 'month' && day.getUTCMonth() !== anchor.getUTCMonth()
                  return (
                    <div key={date} data-day={date} {...dropZone(date)}
                      className={`day ${(day.getUTCDay()+6)%7 > 4 ? 'weekend' : ''} ${outside ? 'outside' : ''} ${date === today ? 'current' : ''} ${target === date ? 'drop-active' : ''}`}>
                      <div className="day-head">
                        {view==='week' && <span className="week-day-name">{weekdays[index]}</span>}
                        <time dateTime={date} aria-label={formatDay(day)}>{['day','list'].includes(view) ? weekdays[(day.getUTCDay()+6)%7]+' '+formatDay(day) : day.getUTCDate()}</time>
                        <button className="day-add" aria-label={`Новый пост на ${formatDay(day)}`} onClick={() => createPost(date)}><Plus size={15} /></button>
                      </div>
                      <div className="day-posts">{!calendar.groupBy?daily.map(card):
                        (calendar.groupBy==='org'?workspace.organizations.map(o=>[o.name,daily.filter(p=>p.organization===o.id)]):
                          [...new Set(daily.flatMap(postPlatforms))].map(k=>[platforms[k]||k,daily.filter(p=>postPlatforms(p).includes(k))]))
                          .filter(([,items])=>items.length).map(([label,items])=><section key={label} aria-label={label}><h4>{label}</h4>{items.map(card)}</section>)}
                        {milestones.get(date)?.map(({post,field,label})=><button type="button" key={post.id+field}
                          className="w-full rounded border-l-2 border-amber-500 bg-amber-50 px-2 py-1 text-left text-xs hover:bg-amber-100"
                          onClick={()=>setEditor(post)} aria-label={label+' · '+post.title}>
                          <strong className="block">{label}</strong><span>{post.title}</span>
                        </button>)}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
            <footer className="calendar-footer"><span>{count} {{ one: 'публикация', few: 'публикации', many: 'публикаций' }[postCount]}</span><div className="calendar-footer-tools"><CalendarMove materials={filtered.filter(canMove)} organizationNames={organizationNames} onMove={moveCalendarPost}/><span>МСК</span></div></footer>
          </section>
          <aside data-workspace-target="bank" className={`ideas ${target === '' ? 'drop-active' : ''}`} {...dropZone('')} aria-labelledby="ideas-title">
            <div className="ideas-heading">
              <span className="idea-icon"><Lightbulb size={17} aria-hidden="true" /></span>
              <h2 id="ideas-title">Банк идей</h2>
              <span className="idea-count">{ideas.length}</span>
            </div>
            <button className="add-idea" onClick={() => createPost()}><Plus size={15} aria-hidden="true" />Добавить идею</button>
            <div className="idea-list">
              {ideas.length ? ideas.map(card) : <div className="empty"><Archive size={20} aria-hidden="true" />{hasFilters?'Нет идей по выбранным условиям':'Здесь пока нет идей'}</div>}
            </div>
            <IdeaRegister workspace={workspace} organization={organization} onOpen={async id=>{
              const material=await api('/posts/'+id)
              setPosts(items=>[...items.filter(item=>item.id!==id),material])
              setEditor(material)
            }}/>
            {myTasks.length>0 && <section aria-label="Мои доработки"><h3>Мои доработки · {myTasks.length}</h3>
              {myTasks.map(task=><button type="button" className="secondary" key={task.material_id} onClick={async()=>{
                try {
                  const current=await api('/posts/'+task.material_id)
                  if(!current) throw new Error('Материал недоступен')
                  setPosts(items=>[...items.filter(item=>item.id!==current.id),current])
                  setEditor(current)
                } catch(error){setNotice(error.message)}
              }}>{task.title} · до {task.due}</button>)}
            </section>}
            {taskError && <small role="alert">Задачи недоступны · {taskError}</small>}
            {ideas.some(canMove) && <p className="idea-help">Чтобы назначить дату, откройте идею и заполните поле «Дата публикации».</p>}
          </aside>
        </div>
        <section className="planning-tools" aria-labelledby="planning-tools-title">
          <h2 id="planning-tools-title">Инструменты планирования</h2>
          <div className="planning-tool-list">
        <QuickIntake key={organization} workspace={workspace} organization={organization} onSave={savePost}/>
        <CalendarBatch materials={filtered.filter(p=>p.revision)} onUpdated={postWindow.refresh}/>
        <div data-workspace-target="series"><WeeklySeries workspace={workspace} organization={organization} from={firstVisible} to={lastVisible} onApplied={postWindow.refresh}/></div>
        <div data-workspace-target="matrix"><ContentMatrix workspace={workspace} organization={organization} platform={platform} from={firstVisible} to={lastVisible}/></div>
        <div data-workspace-target="ecology"><EcologyCalendar organizations={workspace.organizations} scope={organization} today={today} onOpen={async id=>{
          const material=await api('/posts/'+id)
          if(!material) throw new Error('Материал недоступен')
          setPosts(items=>[...items.filter(item=>item.id!==id),material])
          setEditor(material)
        }}/></div>
          </div>
        </section>
        {exampleCount > 0 && <div className="sample-note">В календаре есть примеры. <button onClick={() => { setPosts((items) => items.filter((item) => !item.id.startsWith('example-'))); setNotice('Примеры удалены') }}>Убрать примеры</button></div>}
      </main>}
      </div>
      <div className="toast" role="status">{notice && <span>{notice}</span>}</div>
      {editor && <Editor recovery={recovery?.post === editor ? recovery : null} revisionTask={tasks.find(task=>task.material_id===editor.id)} materials={posts} key={editor.id + ":" + editor.revision + ":" + editor.status + ":" + editor.placed?.length} onWorkflow={async (action,material=editor) => {
        const result = await api("/posts/"+material.id+"/workflow","POST",{...action,revision:material.revision})
        window.dispatchEvent(new Event('revision-tasks-changed'))
        const updated = {...material,...result}
        setPosts(items => items.map(item => item.id === updated.id && item.revision<=updated.revision ? updated : item))
        setEditor(open=>open===editor ? updated : open)
      }} workspace={workspace} onTemplateSaved={templateSaved} post={editor} onClose={() => setEditor(null)} onSave={savePost}
        onDelete={async (id,revision) => { await api("/posts/"+id+"?revision="+revision,"DELETE"); setPosts((items) => items.filter((post) => post.id !== id)); setEditor(null); setNotice('Пост удалён') }} />}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Access>{props => <App {...props} />}</Access>)










