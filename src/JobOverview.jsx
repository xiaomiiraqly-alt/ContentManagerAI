import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useId,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

const types={image:'Генерация изображений',process:'Производственный сценарий',monitor:'Опрос источников',all:'Все типы',archive:'Импорт архива',ai:'ИИ и поиск',delivery:'Доставка',index:'Индексация',video:'Экспорт видео',recognition:'Распознавание',photo:'Обработка фотографий'}
const groups={all:'Все состояния',active:'Незавершённые',attention:'Требуют внимания',complete:'Завершённые'}
const states={continued:'Завершено с замечаниями',queued:'В очереди',waiting:'Ожидает',running:'Выполняется',paused:'На паузе',sending:'Отправляется',
  unknown:'Нужна сверка',failed:'Ошибка',ready:'Готово',done:'Завершено',sent:'Опубликовано',cancelled:'Отменено',manual:'Ручная выдача'}
const actions={pause:'Приостановить',resume:'Продолжить',retry:'Повторить',cancel:'Отменить'}
const parts={clip:'Фрагмент',cover:'Обложка',captions:'Субтитры',ocr:'Текст изображения',transcript:'Аудиозапись WAV'}
const format=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'})

function usePage(path,revision){
  const [result,setResult]=useState(null),[attempt,setAttempt]=useState(0)
  useEffect(()=>{
    if(!path)return
    let live=true
    api(path).then(data=>{if(live)setResult({path,revision,attempt,data})}).catch(e=>{if(live)setResult({path,revision,attempt,error:e.message})})
    return ()=>{live=false}
  },[path,revision,attempt])
  const current=result?.path===path && result.revision===revision && result.attempt===attempt?result:null
  return {...current,retry:()=>setAttempt(n=>n+1)}
}
function ReadError({message,retry}){
  return <><p role="alert">{message}</p><button className="secondary" type="button" onClick={retry}>Повторить загрузку</button></>
}
function Navigation({page,setPage,more}){
  if(!page && !more)return null
  return <nav aria-label="Страницы заданий">
    <button type="button" className="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
    {' '+(page+1)+' '}
    <button type="button" className="secondary" disabled={!more} onClick={()=>setPage(page+1)}>Далее</button>
  </nav>
}
function History({path}){
  const [page,setPage]=useState(0)
  const {data,error,retry}=usePage(path+'?page='+page,0)
  if(error)return <ReadError message={error} retry={retry}/>
  if(!data)return <p role="status">Загрузка журнала…</p>
  return <><ol>{data.rows.map(e=><li key={e.id}>{format.format(new Date(e.happened_at))+' МСК · '+states[e.state]+' · попыток '+e.attempt}</li>)}</ol>
    <Navigation page={page} setPage={setPage} more={data.hasMore}/></>
}

function RecognitionText({asset,kind}){
  const [open,setOpen]=useState(false)
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Распознанный текст</summary>
    {open && <SavedText path={'/assets/'+asset+'/'+kind}/>}</details>
}
function SavedText({path}){
  const {data,error,retry}=usePage(path,0)
  if(error)return <ReadError message={error} retry={retry}/>
  return <p className="whitespace-pre-wrap">{!data?'Загрузка…':!data.result?'Оригинал недоступен.':data.result.text||'Текст не найден.'}</p>
}

function Journal({base}){
  const [page,setPage]=useState(0),{data,error,retry}=usePage(base+'/jobs/events?page='+page,0)
  return <section><h3>Журнал работ</h3>{error && <ReadError message={error} retry={retry}/>}
    {!data && !error && <p role="status">Загрузка журнала…</p>}
    <ol>{data?.rows.map(row=><li key={row.id}>{format.format(new Date(row.happened_at))} · {types[row.kind]} · {row.job_id} · {states[row.state]||row.state}</li>)}</ol>
    <Navigation page={page} setPage={setPage} more={data?.hasMore}/></section>
}
function CenterDetails({base,onMaterial}){
  const [view,setView]=useState('tasks'),[page,setPage]=useState(0)
  const {data,error,retry}=usePage(base+'/jobs/center?'+new URLSearchParams({view,page}),0)
  return <section><label>Подробности<select value={view} onChange={e=>{setView(e.target.value);setPage(0)}}>
    {Object.entries({tasks:'Открытые задачи',decisions:'Ожидающие решения',blocks:'Блокировки',usage:'Расход по операциям'}).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
    {error && <ReadError message={error} retry={retry}/>}
    {!data && !error && <p role="status">Загрузка подробностей…</p>}{data && !data.rows.length && <p>Записей нет.</p>}
    <ul>{data?.rows.map(r=><li key={r.id}>{r.title} · {r.detail}{r.material && onMaterial && <OpenMaterialButton className="secondary" id={r.material} onOpen={onMaterial}>Открыть материал</OpenMaterialButton>}</li>)}</ul>
    <Navigation page={page} setPage={setPage} more={data?.hasMore}/></section>
}
function Retention({path,initial}){
  const hint=useId(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(null),[current,setCurrent]=useState(initial)
  async function save(event){
    event.preventDefault()
    if(busy)return
    const days=Number(new FormData(event.currentTarget).get('days'))
    setBusy(true);setError('');setSaved(null)
    try{const row=await api(path,'PUT',{days});setCurrent(row.days);setSaved(row.days)}
    catch(cause){setError(cause.message)}
    finally{setBusy(false)}
  }
  return <form className="retention-form planning-fields" onSubmit={save}>
    <label>Хранение завершённых работ в очереди и журнале, дней
      <input required name="days" type="number" min="7" max="730" step="1" aria-describedby={hint} defaultValue={initial??''}
        disabled={busy} onChange={()=>{setSaved(null);setError('')}}/>
    </label><small id={hint}>{current==null?'Сейчас срок хранения не ограничен. ':''}От 7 до 730 дней.</small>
    <button className="secondary" disabled={busy}>{busy?'Сохранение…':'Сохранить срок'}</button>
    {error && <p role="alert">{error}</p>}{saved!==null && <p role="status">Срок хранения сохранён · {saved} дн.</p>}
  </form>
}
function Jobs({organization,onMaterial,section}){
  const [type,setType]=useState('all'),[group,setGroup]=useState('active'),[page,setPage]=useState(0)
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [search,setSearch]=useState(''),[input,setInput]=useState('')
  const [history,setHistory]=useState('')
  const base='/organizations/'+encodeURIComponent(organization)
  const {data,error,retry}=usePage(section==='#jobs/journal'?null:base+'/jobs?'+new URLSearchParams({type,group,page,search}),revision)
  async function change(job,action,priority){
    if(busy)return
    setBusy(true);setMessage('')
    try{
      if(['process','monitor'].includes(job.type) || action==='priority' || (['pause','resume'].includes(action) && job.type!=='ai') || ['image','index','video'].includes(job.type))
        await api(base+'/jobs/'+job.type+'/'+job.id+'/control','PUT',{action,priority})
      else if(job.type==='archive')await api(base+'/archive/import-jobs/'+job.id,'POST',{action})
      else if(job.type==='delivery')await api('/posts/'+job.material+'/deliveries/'+job.id+'/cancel','POST',{})
      else if(job.type==='recognition')await api('/assets/'+job.asset+'/recognition-jobs/'+job.id+'/'+action,'POST',{})
      else if(job.type==='photo')await api('/assets/'+job.asset+'/photo-variants/jobs/'+job.id+'/'+action,'POST',{})
      else if(job.type==='video')await api('/assets/'+job.asset+'/video-jobs','POST',
        {kind:job.kind,start:Number(job.start_ms)/1000,end:Number(job.end_ms)/1000})
      else if(action==='cancel')await api(base+'/deferred-ai/'+job.id+'/cancel','POST',{})
      else await api(base+'/jobs/ai/'+job.id,'POST',{action})
    }catch(e){setMessage(e.message)}
    finally{setBusy(false);setRevision(n=>n+1)}
  }
  if(section==='#jobs/journal')return <Journal key={organization} base={base}/>
  if(section==='#jobs/automation')return <section className="analysis-panel">{error?<ReadError message={error} retry={retry}/>:!data?<p role="status">Загрузка…</p>:!data.overview?<p>Сводка автоматизации недоступна.</p>:
    <section><h2>Центр автоматизации</h2><p>Учтено токенов · {data.overview.tokens??'нет данных'}. Без данных о расходе · {data.overview.unknown_usage??'нет данных'}.
      Открытых задач · {data.overview.open_tasks}. Шагов на согласовании · {data.overview.approvals}. Выключенных правил · {data.overview.blocks}.</p>
      <CenterDetails base={base} onMaterial={onMaterial}/>
      {data.role==='admin' && <Retention path={base+'/jobs/retention'} initial={data.overview.retention}/>}
    </section>}</section>
  return <section className="analysis-panel">
    <form className="fields" onSubmit={e=>{e.preventDefault();setSearch(input.trim());setPage(0)}}>
      <label>Название или ID задания<input type="search" maxLength={180} value={input} onChange={e=>setInput(e.target.value)}/></label>
      <button className="secondary">Найти</button>
      {search && <button type="button" className="secondary" onClick={()=>{setInput('');setSearch('');setPage(0)}}>Сбросить поиск</button>}
    </form>
    <div className="fields"><label>Тип задачи<select value={type} onChange={e=>{setType(e.target.value);setPage(0)}}>
      {Object.entries(types).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
      <label>Состояние<select value={group} onChange={e=>{setGroup(e.target.value);setPage(0)}}>
        {Object.entries(groups).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
      <button className="secondary" onClick={()=>{setMessage('');setRevision(n=>n+1)}}>Обновить</button>
    </div>
    {message && <p role="alert">{message}</p>}
    {error?<ReadError message={error} retry={retry}/>:!data?<p role="status">Загрузка заданий…</p>:<>
      {data.rows.length===0 && <p>Заданий с выбранными условиями нет.</p>}
      <ul>{data.rows.map(row=>{
        const editable=['admin','editor','approver'].includes(data.role)
        let controls=[]
        if(row.type==='archive' && editable)controls=({queued:['cancel'],running:['cancel'],failed:['retry','cancel']})[row.state] ?? []
        if(row.type==='ai' && editable)controls=({waiting:['pause','cancel'],paused:['resume','cancel'],failed:['retry']})[row.state] ?? []
        if(row.type==='delivery' && row.state==='queued' && ['admin','approver'].includes(data.role))controls=['cancel']
        if(row.type==='video' && row.state==='failed' && editable)controls=['retry']
        if(['recognition','photo'].includes(row.type) && editable){
          if(row.state==='queued')controls=['cancel']
          if(['failed','cancelled'].includes(row.state))controls=['retry']
        }
        const controllable=editable && (row.type!=='delivery'||['admin','approver'].includes(data.role))
        if(controllable && row.type!=='ai'){
          if(['image','index','video'].includes(row.type))controls=['failed','cancelled'].includes(row.state)?['retry']:['waiting','queued'].includes(row.state)?['cancel']:[]
          if(['waiting','queued'].includes(row.state))controls.push('pause')
          if(row.on_hold)controls=['resume']
        }
        if(controllable && ['monitor','process'].includes(row.type)){
          controls=['failed','cancelled'].includes(row.state)?['retry']:row.state==='paused'?['resume','cancel']:['waiting','running','queued'].includes(row.state)?['pause','cancel']:[]
        }
        return <li key={row.type+'/'+row.id}><strong>{row.title}</strong>
          {controllable && (['waiting','queued'].includes(row.state) || row.type==='process' && row.state==='running') && <label>Приоритет<select disabled={busy} value={row.priority||0}
            onChange={e=>change(row,'priority',Number(e.target.value))}><option value="-1">Низкий</option><option value="0">Обычный</option><option value="1">Высокий</option></select></label>}
          <small>ID задания · {row.id}</small>
          <p>{[types[row.type],platforms[row.channel],parts[row.kind],states[row.state]].filter(Boolean).join(' · ')}</p>
          {row.updated && <small>{format.format(new Date(row.updated))} МСК </small>}
          {row.state==='waiting' && row.scheduled && <small>Следующий запуск {format.format(new Date(row.scheduled))} МСК </small>}
          {row.attempts!=null && <small>Попыток {row.attempts}</small>}
          {row.detail && <p>{row.detail}</p>}
          <div className="flex flex-wrap gap-2">{controls.map(action=><button type="button" className="secondary" key={action} disabled={busy}
            onClick={()=>change(row,action)}>{actions[action]}</button>)}
            {row.material && onMaterial && <OpenMaterialButton className="secondary" id={row.material} onOpen={onMaterial}>Открыть материал</OpenMaterialButton>}
            {row.type==='photo' && row.variant && <a className="secondary" href={'/api/assets/'+row.asset+'/photo-variants/'+row.variant+'/download'} download>Скачать фотографию</a>}
            {row.type==='recognition' && row.state==='done' && <RecognitionText asset={row.asset} kind={row.kind}/>}
            {row.type==='video' && row.state==='ready' && <a className="secondary" href={'/api/assets/'+row.asset+'/video-jobs/'+row.id+'/download'} download>Скачать результат</a>}
            {row.type==='ai' && <button type="button" className="secondary" aria-expanded={history===row.id} onClick={()=>setHistory(history===row.id?'':row.id)}>Журнал запроса</button>}
          </div>
          {row.type==='ai' && history===row.id && <History key={row.id+'/'+revision} path={base+'/jobs/ai/'+row.id+'/history'}/>}
        </li>
      })}</ul>
      <Navigation page={page} setPage={setPage} more={data.hasMore}/>
    </>}
  </section>
}

export function JobOverview({organization,organizations,onMaterial,section}){
  const [selection,setSelection]=useState('')
  const id=organization==='all'?(organizations.some(org=>org.id===selection)?selection:organizations[0]?.id):organization
  const owner=organizations.some(org=>org.id===id && org.isOwner)
  const technical=section==='#jobs/journal'||section==='#jobs/automation'
  return <main className="shell page resource-page"><h1>Фоновые задания</h1>
    {owner && <TaskNavigation label="Разделы очереди" section={section} links={[['#jobs','Очередь'],['#jobs/journal','Журнал работ'],['#jobs/automation','Автоматизация']]}/>}
    {organization==='all' && <label className="planning-scope">Организация очереди<select value={id ?? ''} onChange={e=>setSelection(e.target.value)}>
      {organizations.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}</select></label>}
    {technical&&!owner?<p role="status">Этот раздел доступен владельцу организации. <a href="#jobs">К очереди заданий</a></p>:
      id && <Jobs key={id} organization={id} onMaterial={onMaterial} section={section}/>}
  </main>
}
import {TaskNavigation} from './TaskNavigation'
