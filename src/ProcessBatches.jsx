import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {statuses} from './calendar'

const stepLabels={stopped:'Остановлен условием',continued:'Ошибка · продолжено по правилу',pending:'Ожидает зависимостей',waiting:'На согласовании',queued:'В очереди',running:'Выполняется',
  deferred:'Отложен',done:'Готово',skipped:'Пропущен по условию',failed:'Ошибка'}
const editableRoles=['editor','approver','admin']
const countFormat=new Intl.NumberFormat('ru-RU')
const maxItems=50

function progress(item){
  const steps=Object.values(item.state)
  const done=steps.filter(step=>step.status==='done' || step.status==='skipped').length
  return {done,total:steps.length,complete:steps.length>0 && done===steps.length}
}

function BatchResults({batch,busy,editable,command,makeDraft}){
  const completed=batch.items.filter(item=>progress(item).complete).length
  const tokens=batch.items.reduce((sum,item)=>sum+Number(item.tokens ?? 0),0)
  const incompleteUsage=batch.items.some(item=>Boolean(Number(item.unknownUsage)))
  const failures=batch.items.flatMap(item=>Object.entries(item.state)
    .filter(([,step])=>step.status==='failed')
    .map(([id,step])=>({key:item.runId+'/'+id,title:item.title,step:id,reason:step.error || step.reason})))
  return <details className="rounded border p-3"><summary>{batch.name} · {completed} из {batch.items.length} готово
    {batch.cancelled?' · Остановлен':batch.paused?' · На паузе':''}{failures.length?' · Ошибок: '+failures.length:''}</summary>
    {failures.length>0 && <section className="batch-problems" aria-label="Этапы с ошибками">
      <ul>{failures.map(row=><li key={row.key}><strong>{row.title}</strong> · {row.step} · {row.reason || 'Причина ошибки не указана'}</li>)}</ul>
      {editable && !batch.cancelled && !batch.paused && <button className="secondary" disabled={busy} onClick={()=>command(batch,'retry')}>Повторить этапы с ошибками</button>}
    </section>}
    <p>Учтено токенов · {countFormat.format(tokens)}. Лимит пакета · {batch.tokenLimit==null?'без отдельного лимита':countFormat.format(batch.tokenLimit)}.</p>
    {incompleteUsage && <p>Для части операций модель не сообщила расход токенов.</p>}
    {editable && !batch.cancelled && completed<batch.items.length && <div className="flex flex-wrap gap-2">
      <button className="secondary" disabled={busy} onClick={()=>command(batch,batch.paused?'resume':'pause')}>{batch.paused?'Продолжить пакет':'Приостановить пакет'}</button>
      {batch.paused && <p>Начатые этапы могут завершиться. Новые этапы ждут продолжения.</p>}
    </div>}
    <ul>{batch.items.map(item=>{
      const {done,total}=progress(item)
      return <li key={item.runId}><details className="my-2"><summary>{item.title} · Этапы {done} из {total}{item.paused?' · Приостановлен':''}</summary>
        <p>Исходная версия {item.sourceRevision} · Учтено токенов {countFormat.format(item.tokens ?? 0)}{Number(item.unknownUsage)>0?' · Есть операции без данных о расходе':''}</p>
        <dl>{Object.entries(item.state).map(([id,step])=><div key={id}><dt>{id} · {stepLabels[step.status] || step.status}</dt>
          {step.result!=null && <dd className="whitespace-pre-wrap">{step.result}</dd>}
          {editable && !batch.cancelled && step.status==='done' && typeof step.result==='string' && step.result.trim() &&
            <dd><button type="button" className="secondary" disabled={busy} onClick={()=>makeDraft(batch,item,id,step.result)}>Открыть результат как новый черновик</button></dd>}
          {(step.error || step.reason) && <dd>{step.error || step.reason}</dd>}</div>)}</dl>
      </details></li>
    })}</ul>
    {editable && !batch.cancelled && completed<batch.items.length &&
      <button className="secondary batch-stop" disabled={busy} onClick={()=>command(batch,'cancel')}>Окончательно остановить пакет</button>}
  </details>
}

function BatchPanel({organization,open,onDraft}){
  const base='/organizations/'+encodeURIComponent(organization.id)
  const collection=base+'/process-batches'
  const editable=editableRoles.includes(organization.role)
  const [page,setPage]=useState(0),[hasMore,setHasMore]=useState(false)
  const pageUrl=collection+'?page='+page
  const [posts,setPosts]=useState([]),[definitions,setDefinitions]=useState([]),[batches,setBatches]=useState(null)
  const [search,setSearch]=useState(''),[selection,setSelection]=useState([]),[definitionKey,setDefinitionKey]=useState('')
  const [name,setName]=useState(''),[limit,setLimit]=useState(''),[busy,setBusy]=useState(false)
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[pollError,setPollError]=useState('')
  const [refreshVersion,setRefreshVersion]=useState(0)
  const pendingRequest=useRef(null),requestNumber=useRef(0),mutation=useRef(false)
  useEffect(()=>{
    let active=true
    const number=++requestNumber.current
    Promise.all([api(pageUrl),editable?api('/posts'):[],editable?api(base+'/processes'):{definitions:[]},editable?api(collection+'/inputs'):[]])
      .then(([result,materials,processes,inputs])=>{
        if(!active || number!==requestNumber.current)return
        setHasMore(result.hasMore);setBatches(result.batches);setPosts([...materials.filter(post=>post.organization===organization.id),...inputs]);setDefinitions(processes.definitions)
        setError('');setPollError('')
      }).catch(e=>{if(active && number===requestNumber.current)setError(e.message)})
    return ()=>{active=false}
  },[base,pageUrl,editable,organization.id,refreshVersion])

  const polling=open && !busy && batches?.some(batch=>!batch.cancelled && batch.items.some(item=>!item.paused && Object.values(item.state)
    .some(step=>step.status==='running' || (!batch.paused && ['queued','deferred'].includes(step.status)))))
  useEffect(()=>{
    if(!polling)return
    let active=true,timer
    async function read(){
      const number=requestNumber.current
      try{
        const result=await api(pageUrl)
        if(active && number===requestNumber.current){setHasMore(result.hasMore);setBatches(result.batches);setPollError('')}
      }catch(e){if(active && number===requestNumber.current)setPollError(e.message)}
      finally{if(active)timer=setTimeout(read,5000)}
    }
    timer=setTimeout(read,5000)
    return ()=>{active=false;clearTimeout(timer)}
  },[pageUrl,polling,refreshVersion])

  async function perform(task){
    if(mutation.current)return
    mutation.current=true
    ++requestNumber.current
    setBusy(true);setError('');setNotice('')
    try{await task()}catch(e){setError(e.message)}
    finally{mutation.current=false;setBusy(false)}
  }
  function makeDraft(batch,item,step,expectedResult){
    perform(async()=>{
      const saved=await api(collection+'/'+batch.id+'/runs/'+item.runId+'/draft','POST',{step,expectedResult})
      await onDraft(saved.id)
      setNotice(saved.created?'Черновик добавлен в банк идей':'Открыт ранее созданный черновик')
    })
  }
  function command(batch,action){
    perform(async()=>{
      await api(collection+'/'+batch.id,'POST',{action,revision:batch.revision})
      setRefreshVersion(value=>value+1)
      setNotice({cancel:'Пакет остановлен',retry:'Этапы с ошибками отправлены на повтор',pause:'Пакет приостановлен',resume:'Пакет продолжен'}[action])
    })
  }
  const definition=definitions.find(row=>row.id+'/'+row.revision===definitionKey)
  const text=search.trim().toLocaleLowerCase('ru')
  const visible=posts.filter(post=>[post.title,post.tag].some(field=>String(field || '').toLocaleLowerCase('ru').includes(text)))
  const selectedIds=new Set(selection.map(item=>item.id))
  const postsById=new Map(posts.map(post=>[post.id,post]))
  const stale=selection.filter(item=>postsById.get(item.id)?.revision!==item.revision)
  function add(items){
    setSelection(previous=>{
      const ids=new Set(previous.map(item=>item.id))
      const extra=items.filter(item=>!ids.has(item.id)).slice(0,maxItems-previous.length)
      return [...previous,...extra.map(({id,revision,title,kind})=>({id,revision,title,kind}))]
    })
  }
  async function start(event){
    event.preventDefault()
    if(!selection.length || !definition || stale.length)return
    await perform(async()=>{
      const payload={name:name.trim(),definitionId:definition.id,definitionRevision:definition.revision,
        materials:selection.map(({id,revision,kind})=>({id,revision,kind})),tokenLimit:limit===''?null:Number(limit)}
      const signature=JSON.stringify(payload)
      if(pendingRequest.current?.signature!==signature)pendingRequest.current={id:crypto.randomUUID(),signature}
      await api(collection,'POST',{...payload,id:pendingRequest.current.id})
      setPage(0);setRefreshVersion(value=>value+1)
      pendingRequest.current=null;setSelection([]);setName('');setNotice('Пакет создан')
    })
  }
  return <div className="grid gap-3">
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {pollError && <p role="status">Не удалось обновить результаты · {pollError}</p>}
    <button className="secondary" disabled={busy} onClick={()=>setRefreshVersion(n=>n+1)}>Обновить материалы и пакеты</button>
    {batches===null && !error && <p role="status">Загружаем пакеты…</p>}
    {editable && batches!==null && <form onSubmit={start}><fieldset className="fields" disabled={busy}>
      <legend>Новый пакет · {organization.name}</legend>
      <label>Название пакета<input required maxLength={180} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Производственный сценарий<select required value={definitionKey} onChange={e=>setDefinitionKey(e.target.value)}>
        <option value="">Выберите сохранённый сценарий</option>
        {definitions.map(row=><option key={row.id} value={row.id+'/'+row.revision}>{row.blueprint.name} · версия {row.revision}</option>)}
      </select></label>
      {definition && <details className="wide"><summary>Этапы сценария · {definition.blueprint.steps.length}</summary>
        <ul>{definition.blueprint.steps.map(step=><li key={step.id}>{step.label}{step.needs.length>0 &&
          <small> · После этапов: {step.needs.map(id=>definition.blueprint.steps.find(row=>row.id===id)?.label || id).join(', ')}</small>}</li>)}</ul>
      </details>}
      <label>Лимит токенов пакета<input type="number" step="1" min="0" placeholder="Без отдельного лимита" value={limit} onChange={e=>setLimit(e.target.value)}/></label>
      <small>Лимит применяется при новом запросе к модели. Повтор из кеша не расходует токены.</small>
      <label className="wide">Поиск материалов<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Название или рубрика"/></label>
      <div className="wide flex flex-wrap items-center gap-2"><span>Выбрано {selection.length} из {maxItems}</span>
        <button type="button" className="secondary" disabled={selection.length>=maxItems || !visible.some(post=>!selectedIds.has(post.id))}
          onClick={()=>add(visible)}>Добавить найденные до лимита</button>
        <button type="button" className="secondary" disabled={!selection.length} onClick={()=>setSelection([])}>Очистить выбор</button>
      </div>
      {stale.length>0 && <div className="wide" role="alert"><p>После выбора изменились или удалены материалы: {stale.map(row=>row.title).join(', ')}.</p>
        <button type="button" className="secondary" onClick={()=>setSelection(items=>items.filter(item=>postsById.get(item.id)?.revision===item.revision))}>Убрать устаревшие версии</button>
      </div>}
      <div className="wide grid max-h-72 gap-2 overflow-auto">{visible.map(post=><label key={post.id}>
        <input type="checkbox" checked={selectedIds.has(post.id)} disabled={!selectedIds.has(post.id) && selection.length>=maxItems}
          onChange={e=>e.target.checked?add([post]):setSelection(list=>list.filter(item=>item.id!==post.id))}/>
        {' '}{post.title} · {post.date || 'Банк идей'} · {({event:'Событие',candidate:'Кандидат мониторинга'})[post.kind] || statuses[post.status] || post.status}
      </label>)}
      {!visible.length && <p>{posts.length?'Материалы по запросу не найдены':'В организации пока нет материалов'}</p>}</div>
      <button className="primary" disabled={!name.trim() || !selection.length || !definition || stale.length>0}>Запустить пакет</button>
    </fieldset></form>}
    {batches && <section aria-label="Результаты пакетов"><h3>Результаты пакетов</h3>
      {batches.length?batches.map(batch=><BatchResults key={batch.id} batch={batch} editable={editable} busy={busy} command={command} makeDraft={makeDraft}/>):<p>Пакетов пока нет.</p>}
      {(page>0||hasMore) && <nav aria-label="Страницы пакетов"><button className="secondary" disabled={busy||page===0} onClick={()=>setPage(value=>value-1)}>Назад</button>
        <span> Страница {page+1} </span><button className="secondary" disabled={busy||!hasMore} onClick={()=>setPage(value=>value+1)}>Далее</button></nav>}
    </section>}
  </div>
}

export function ProcessBatches({organization,onDraft}){
  const [visited,setVisited]=useState(false),[open,setOpen]=useState(false)
  return <details onToggle={event=>{
    if(event.target!==event.currentTarget)return
    setOpen(event.currentTarget.open)
    if(event.currentTarget.open)setVisited(true)
  }}><summary>Пакетная обработка материалов</summary>
    {visited && <BatchPanel key={organization.id} organization={organization} open={open} onDraft={onDraft}/>}
  </details>
}
