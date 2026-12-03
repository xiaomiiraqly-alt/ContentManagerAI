import {DeferredAiRequests, PublicAiPermission, confirmPublicAi} from './DeferredAiRequests'
import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useState} from 'react'
import {SourceSearch} from './SourceSearch'
import {api} from './Access'

const statuses={pending:'На проверке',accepted:'В банке идей',dismissed:'Отклонённые'}
const dateFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short'})

function FeedCatalog({base,editable,sources,onChanged,onImported,reload,onError}){
  const [busy,setBusy]=useState(false),[channels,setChannels]=useState([])
  useEffect(()=>{let active=true;api(base+'/channels').then(v=>{if(active)setChannels(v)}).catch(e=>{if(active)onError(e.message)});return ()=>{active=false}},[base])
  const [sourceError,setSourceError]=useState(null)
  async function perform(action,sourceId){
    setBusy(true);setSourceError(null)
    try{await action()}catch(error){if(sourceId)setSourceError({id:sourceId,text:error.message});else onError(error.message)}
    finally{setBusy(false)}
  }
  function save(event,row){
    event.preventDefault()
    const form=event.currentTarget,fields=Object.fromEntries(new FormData(form))
    perform(async()=>{
      if(row)await api(base+'/sources/'+row.id,'PATCH',{...fields,enabled:fields.enabled==='on',revision:row.revision})
      else await api(base+'/sources','POST',fields)
      if(!row)form.reset()
      onChanged('Источник сохранён')
    },row?.id)
  }
  const groups=new Map()
  for(const row of sources){const key=row.group_name||'Без группы';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row)}
  return <details><summary>Каталог источников</summary>
    {editable && <form className="fields" onSubmit={e=>save(e,null)}>
      <label>Название источника<input name="title" maxLength="240" required/></label>
      <label>Адрес нового источника<input name="url" type="url" maxLength="2048" required/></label>
      <label>Группа нового источника<input name="group" maxLength="120"/></label>
      <button className="secondary" disabled={busy}>Добавить источник</button>
    </form>}
    <button className="secondary" onClick={reload}>Обновить список источников</button>
    {[...groups].map(([group,items])=><section key={group}><h4>{group}</h4>
      {items.map(row=><details key={row.id+'/'+row.revision}><summary>{row.title}{row.enabled?'':' · отключён'}</summary>
        <a href={row.url} target="_blank" rel="noopener noreferrer">{row.url}</a>
        {editable && <><form className="fields" onSubmit={e=>save(e,row)}>
          <label>Название<input name="title" required defaultValue={row.title} maxLength="240"/></label>
          <label>Группа<input name="group" defaultValue={row.group_name} maxLength="120"/></label>
          <label>Привязать источник к каналу<select name="channel" defaultValue={row.channel_id||''}><option value="">Общий источник</option>
            {channels.map(c=><option key={c.id} value={c.id}>{c.platform}</option>)}</select></label>
          <label>Период опроса<select name="pollMinutes" defaultValue={row.poll_minutes||0} disabled={!row.url.startsWith('https://')}>
            {[[0,'Вручную'],[15,'15 минут'],[60,'Час'],[360,'6 часов'],[1440,'Сутки']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          {row.poll_checked_at && <small>{dateFormat.format(new Date(row.poll_checked_at))} · {row.poll_result}</small>}
          <label><input type="checkbox" name="enabled" defaultChecked={row.enabled}/> Источник включён</label>
          <button className="secondary" disabled={busy}>Сохранить источник</button>
        </form>{row.enabled && row.url.startsWith('https://') && <button className="secondary" disabled={busy} onClick={()=>perform(async()=>{
          const data=await api(base+'/sources/'+row.id+'/refresh','POST',{background:true})
          if(data.deferred)onChanged('Опрос добавлен в фоновые задания');else onImported(data)
        },row.id)}>Получить свежие записи</button>}</>}
        {sourceError?.id===row.id && <p role="alert">{sourceError.text}</p>}
      </details>)}
    </section>)}
  </details>
}

function CandidateResearch({row,base,organization}){
  const [fields,setFields]=useState({url:'',date:'',excerpt:''}),[sources,setSources]=useState(row.research_sources||[])
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function save(event){
    event.preventDefault();setBusy(true);setError('')
    try{
      const data=await api(base+'/'+row.id+'/research','POST',fields)
      setSources(data.sources);setFields({url:'',date:'',excerpt:''})
    }catch(cause){setError(cause.message)}finally{setBusy(false)}
  }
  return <details><summary>Исследовать тему и прикрепить источники</summary>
    <SourceSearch organization={organization} onSelect={item=>setFields({url:item.url,date:item.date||'',excerpt:item.excerpt||''})} selectionBlocked={busy}/>
    <form className="fields" onSubmit={save}><fieldset disabled={busy}>{[['url','Ссылка на источник','url'],['date','Проверенная дата публикации','date'],['excerpt','Проверенная выдержка','text']].map(([key,title,type])=>
      <label key={key}>{title}<input type={type} required maxLength={key==='url'?2048:3500} value={fields[key]} onChange={event=>setFields({...fields,[key]:event.target.value})}/></label>)}
      <button className="secondary">Прикрепить к кандидату</button></fieldset></form>
    {error && <p role="alert">{error}</p>}
    <ul>{sources.map(source=><li key={source.id}><a href={source.url} target="_blank" rel="noreferrer">{source.date}</a> · {source.excerpt}</li>)}</ul>
  </details>
}

function CandidateReview({row,organizationId,busy,onReview,onQueued}){
  const [title,setTitle]=useState(row.title),[brief,setBrief]=useState('')
  const [suggestions,setSuggestions]=useState([]),[loading,setLoading]=useState(false),[notice,setNotice]=useState('')
  const [allowNext,setAllowNext]=useState(false)
  async function suggest(){
    const allowExternal=allowNext
    setAllowNext(false)
    if(allowExternal && !confirmPublicAi('feed-topics','исходный заголовок, выдержка из записи ленты и площадка Telegram'))return
    setLoading(true);setNotice('')
    try{
      const data=await api('/editor-ai','POST',{organization:organizationId,action:'feed-topics',background:true,title:row.title,
        body:'',category:'',channels:['telegram'],candidateId:row.id,...(allowExternal?{allowExternal:true}:{})})
      if(data.deferred && data.id){onQueued({organization:organizationId,id:data.id});setNotice('Подбор тем отложен. Ответ появится в очереди.');return}
      const options=Array.isArray(data.suggestions)?data.suggestions.filter(option=>
        typeof option?.title==='string' && option.title.trim() && option.title.length<=180 &&
        typeof option.angle==='string' && option.angle.trim() && option.angle.length<=4000):[]
      setSuggestions(options)
      if(!options.length)setNotice('Помощник не предложил тем. Можно заполнить задание вручную.')
    }catch(error){setNotice(error.message)}
    finally{setLoading(false)}
  }
  return <form className="fields" onSubmit={event=>onReview(event,row,event.nativeEvent.submitter?.value||'accepted')}>
    <details><summary>Исходные сведения для подбора темы</summary>
      <p>{row.title}</p><p>{row.source_excerpt||'В ленте есть только заголовок.'}</p>
    </details>
    <label>Заголовок идеи<input name="title" value={title} onChange={event=>setTitle(event.target.value)} required maxLength={180}/></label>
    <label>Редакционное задание<textarea name="editorialBrief" value={brief} onChange={event=>setBrief(event.target.value)} maxLength={4000}/></label>
    <PublicAiPermission checked={allowNext} disabled={loading || busy} onChange={setAllowNext}/>
    <div><button type="button" className="secondary" disabled={loading||busy} onClick={suggest}>{loading?'Подбираем темы…':'Предложить темы с ИИ'}</button>
      {notice && <span role="status">{notice}</span>}</div>
    {suggestions.length>0 && <ul aria-label="Варианты тем">{suggestions.map((option,index)=><li key={index}>
      <strong>{option.title}</strong><p>{option.angle}</p><button className="secondary" type="button" disabled={busy}
        onClick={()=>{setTitle(option.title);setBrief(option.angle)}}>Выбрать тему «{option.title}»</button>
    </li>)}</ul>}
    {!row.published_at && <label>Проверенная дата публикации<input type="date" required name="publicationDate"/></label>}
    <div><button className="secondary" value="accepted" disabled={busy}>В банк идей</button>
      <button className="secondary" value="dismissed" formNoValidate disabled={busy}>Отклонить</button></div>
  </form>
}

export function FeedMonitor({organization,onAccepted}){
  return organization?<FeedQueue key={organization.id} organization={organization} onAccepted={onAccepted}/>:null
}
function FeedQueue({organization,onAccepted}){
  const base='/organizations/'+encodeURIComponent(organization.id)+'/feed-candidates'
  const editable=['editor','approver','admin'].includes(organization.role)
  const [decision,setDecision]=useState('pending'),[page,setPage]=useState(0),[revision,setRevision]=useState(0)
  const [sources,setSources]=useState([])
  const [queuedAi,setQueuedAi]=useState(null)
  const [failedOpen,setFailedOpen]=useState(null)
  const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const query=base+'?'+new URLSearchParams({decision,page})
  useEffect(()=>{
    let active=true
    api(query).then(value=>{if(active)setResult({query,...value})}).catch(error=>{if(active)setResult({query,error:error.message})})
    return ()=>{active=false}
  },[query,revision])
  useEffect(()=>{
    let active=true
    api(base+'/sources').then(data=>{if(active)setSources(data)}).catch(error=>{if(active)setMessage(error.message)})
    return ()=>{active=false}
  },[base,revision])
  function imported(data){
    setMessage('Добавлено: '+data.added+'. Повторов: '+data.duplicates+'. Без заголовка или ссылки: '+data.skipped+'.')
    setDecision('pending');setPage(0);setRevision(n=>n+1)
  }
  async function importFeed(event){
    event.preventDefault()
    const fields=new FormData(event.currentTarget),file=fields.get('feed')
    setBusy(true);setMessage('')
    try{
      if(file.size>1024*1024)throw new Error('Максимальный размер файла — 1 МБ')
      const data=await api(base+'/import','POST',{url:fields.get('url'),xml:await file.text()})
      imported(data)
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  async function addArticle(event){
    event.preventDefault()
    const form=event.currentTarget
    const {source,publicationDate,...entry}=Object.fromEntries(new FormData(form))
    setBusy(true);setMessage('')
    try{
      imported(await api(base+'/sources/'+source+'/articles','POST',{...entry,publicationDate:publicationDate||undefined}))
      form.reset()
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  async function review(event,row,next){
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    setBusy(true);setMessage('')
    try{
      const data=next==='accepted'?{decision:next,title:fields.get('title'),editorialBrief:fields.get('editorialBrief'),publicationDate:fields.get('publicationDate')||undefined}:{decision:next}
      const reviewed=await api(base+'/'+row.id+'/review','POST',data)
      setMessage(next==='accepted'?'Тема добавлена в банк идей':'Кандидат отклонён')
      if(result.rows.length===1 && page>0)setPage(page-1)
      setRevision(n=>n+1)
      if(next==='accepted' && onAccepted && reviewed.material){
        setFailedOpen(null)
        try{await onAccepted(reviewed.material)}
        catch(e){setFailedOpen({id:reviewed.material,message:e instanceof TypeError?'Не удалось открыть материал. Проверьте соединение.':e.message})}
      }
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <section className="analysis-panel" aria-label="Мониторинг лент">
    <h3>Мониторинг RSS и Atom · {organization.name}</h3>
    {editable && <DeferredAiRequests organization={organization.id} queued={queuedAi}/>}
    <FeedCatalog base={base} editable={editable} sources={sources} reload={()=>setRevision(n=>n+1)} onError={setMessage}
      onChanged={note=>{setMessage(note);setRevision(n=>n+1)}} onImported={imported}/>
    {editable && <form className="fields" onSubmit={importFeed}>
      <label>Адрес ленты<input type="url" required name="url" list={"feed-urls-"+organization.id} maxLength={2048}/></label>
      <datalist id={"feed-urls-"+organization.id}>{sources.filter(row=>row.enabled).map(row=><option key={row.id} value={row.url}>{row.title}</option>)}</datalist>
      <label>Файл RSS или Atom<input type="file" required name="feed" accept=".xml,.rss,.atom,text/xml,application/xml,application/rss+xml,application/atom+xml"/></label>
      <button className="secondary" disabled={busy}>Импортировать кандидатов</button>
    </form>}
    {editable && sources.some(row=>row.enabled) && <details><summary>Добавить публикацию сайта или канала</summary>
      <form className="fields" onSubmit={addArticle}><fieldset disabled={busy} className="wide grid gap-2">
        <label>Источник публикации<select name="source" required>{sources.filter(row=>row.enabled).map(row=>
          <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
        <label>Ссылка на публикацию<input name="url" type="url" required maxLength={2048}/></label>
        <label>Исходный заголовок<input name="title" required maxLength={180}/></label>
        <label>Выдержка из публикации<textarea name="excerpt" required maxLength={3500}/></label>
        <label>Дата публикации, если известна<input type="date" name="publicationDate"/></label>
        <button className="secondary">Добавить на проверку</button>
      </fieldset></form>
    </details>}
    <p role="status">{message}</p>
    {failedOpen && <div>
      {failedOpen.message && <p role="alert">{failedOpen.message}</p>}
      <OpenMaterialButton id={failedOpen.id} className="secondary" onOpen={async id=>{
        setFailedOpen({id,message:''});await onAccepted(id);setFailedOpen(null)
      }}>Открыть добавленный материал</OpenMaterialButton>
    </div>}
    <label>Кандидаты<select value={decision} onChange={event=>{setDecision(event.target.value);setPage(0)}}>
      {Object.entries(statuses).map(([key,title])=><option key={key} value={key}>{title}</option>)}
    </select></label>
    {result?.query!==query?<p>Загрузка…</p>:result.error?<p role="alert">{result.error}</p>:<>
      {result.rows.length?<ul>{result.rows.map(row=><li key={row.id} className="grid gap-1 my-3">
        <a href={row.article_url} target="_blank" rel="noopener noreferrer">{row.title}</a>
        <small>Источник: <a href={row.feed_url} target="_blank" rel="noopener noreferrer">{sources.find(source=>source.url===row.feed_url)?.title || row.feed_url}</a></small>
        <small>{row.published_at?'Опубликовано '+dateFormat.format(new Date(row.published_at)):'Дата публикации не указана'} · Обнаружено {dateFormat.format(new Date(row.discovered_at))}</small>
        {editable && decision==='pending' && <CandidateResearch row={row} base={base} organization={organization.id}/>}
        {editable && decision==='pending' && <CandidateReview row={row} organizationId={organization.id} busy={busy} onReview={review} onQueued={setQueuedAi}/>}
      </li>)}</ul>:<p>Кандидатов с этим статусом нет.</p>}
      {(page>0||result.hasMore) && <nav aria-label="Страницы кандидатов">
        <button type="button" disabled={!page||busy} onClick={()=>setPage(page-1)}>Назад</button>
        <button type="button" disabled={!result.hasMore||busy} onClick={()=>setPage(page+1)}>Далее</button>
      </nav>}
    </>}
  </section>
}
