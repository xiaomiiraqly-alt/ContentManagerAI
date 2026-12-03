import {channelNetwork} from './channel-address.js'
import {DispatchOptions,GroupDispatch,RubricPolicy} from './DispatchOptions'
import {channelLabel} from './calendar'
import {useEffect,useState} from 'react'
import {api} from './Access'
import {DeliveryState} from './DeliveryState'
import {platforms} from './calendar'

export function DeliveryControl(){
  const [control,setControl]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [read,setRead]=useState(0)
  useEffect(()=>{
    let active=true
    api('/delivery-control').then(row=>{if(active)setControl(row)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[read])
  function retry(){
    setError('');setControl(null);setRead(n=>n+1)
  }
  async function toggle(){
    setBusy(true);setError('')
    try{setControl(await api('/delivery-control','PUT',{revision:control.revision,paused:!control.paused}))}
    catch(e){setControl(null);setError(e.message)}
    finally{setBusy(false)}
  }
  return <section className="analysis-panel mt-4" aria-label="Доставка в каналы">
    <h2>Доставка в каналы</h2>
    {control && <><p>{control.paused?'Общая пауза включена':'Общая пауза снята'}</p>
      <p>Пауза действует для всех организаций. Фоновая отправка доступна для каналов с подключённым обработчиком.</p>
      {control.recoveryId && <p role="status">База восстановлена из копии. Отправки заблокированы до завершения сверки доставок.</p>}
      {control.editable && !control.recoveryId && <button className="secondary" disabled={busy} onClick={toggle}>
        {control.paused?'Снять общую паузу':'Приостановить доставку'}
      </button>}</>}
    {!control && !error && <p role="status">Загрузка состояния доставки…</p>}
    {error && <><p role="alert">{error}</p><button type="button" className="secondary" onClick={retry}>Повторить загрузку</button></>}
  </section>
}

export function PostDeliveries({post,channels,disabled}){
  const [jobs,setJobs]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [open,setOpen]=useState(false),[connections,setConnections]=useState(null)
  useEffect(()=>{
    if(!open)return
    let current=true,timer
    async function refresh(){
      try{
        const rows=await api('/organizations/'+encodeURIComponent(post.organization)+'/delivery-connections')
        if(current)setConnections(Object.fromEntries(rows.map(row=>[row.id,row])))
      }catch{if(current)setConnections({})}
      if(current)timer=setTimeout(refresh,30000)
    }
    setConnections(null);refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[open,post.organization])
  const path='/posts/'+post.id+'/deliveries'
  const [refreshKey,setRefreshKey]=useState(0)
  useEffect(()=>{
    let active=true,timer
    async function readJobs(){
      try{
        const rows=await api(path)
        if(active)setJobs(rows)
      }catch(e){
        if(active){setJobs(null);setError(e.message)}
      }
      if(active && open)timer=setTimeout(readJobs,10000)
    }
    if(!busy)readJobs()
    return ()=>{active=false;clearTimeout(timer)}
  },[path,post.revision,open,busy,refreshKey])
  async function change(channel,job,options={}){
    setBusy(true);setJobs(null);setError('')
    try{
      if(job)await api(path+'/'+job.id+'/cancel','POST',{})
      else await api(path,'POST',{channel,revision:post.revision,...options})
    }catch(e){setError(e.message)}
    finally{setBusy(false);setRefreshKey(n=>n+1)}
  }
  const channelName=id=>{const channel=channels.find(c=>c.id===id);return channel?channelLabel(channel):id}
  const labels={queued:'В очереди',sending:'Отправляется',unknown:'Требуется сверка',sent:'Опубликовано',failed:'Отправка не подтверждена',manual:'Ручная выдача'}
  const reason={user:'Отменено редакцией',manual_placement:'Снято после ручного размещения',version_changed:'Снято после изменения материала'}
  const targets=channels.filter(c=>c.org_id===post.organization && post.platforms.includes(c.platform))
  function currentState(channel){
    if(!jobs)return 'Получаем состояние'
    const attempts=jobs.filter(job=>job.channel_id===channel.id)
    const unresolved=attempts.find(job=>job.state==='sending' || job.state==='unknown')
    if(unresolved)return labels[unresolved.state]+(unresolved.revision!==post.revision?' · версия '+unresolved.revision:'')
    const current=attempts.find(job=>job.revision===post.revision)
    if(post.placed?.includes(channel.id) || current?.state==='sent')return 'Размещение подтверждено'
    if(current)return labels[current.state] ?? reason[current.cancel_reason] ?? 'Отменено'
    return 'Размещение ещё не подтверждено'
  }
  if(!['ready','published'].includes(post.status) && !jobs?.length && !error)return null
  return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>Очередь доставки</summary>
    {connections && <ul aria-label="Подключения каналов">{targets.map(c=>
      <li key={c.id}>{channelLabel(c)} · {connections[c.id]?.state==='configured'?'Обработчик настроен':
        connections[c.id]?.state==='manual'?'Ручное размещение':'Нет актуальных сведений об обработчике'} · {currentState(c)}
        {connections[c.id]?.operations && <details><summary>Разрешения на сервере</summary>
          <p>{connections[c.id].checked?connections[c.id].checked.detail+' · '+new Date(connections[c.id].checked.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'Права токена ещё не проверены.'}</p><ul>{Object.entries(connections[c.id].operations).map(([op,enabled])=><li key={op}>{{delivery:'Доставка',edit:'Правка',withdraw:'Отзыв',compare:'Сверка',archive:'Архив',statistics:'Статистика',audience:'Аудитория'}[op]} · {enabled?'Настроено':'Ручной маршрут'} · {({true:'Право подтверждено',false:'Права нет',admin:'Бот — администратор; нужна подписка на события',export:'История через экспорт',events:'Входящие события'})[connections[c.id].checked?.permissions?.[op]]??'Право площадки не установлено'}</li>)}</ul>
        </details>}</li>)}</ul>}
    <p>Ожидающие задания можно отменить до начала отправки.</p>
    {jobs && post.status==='ready' && <GroupDispatch revision={post.revision} path={path} targets={targets.filter(c=>['telegram','vk','max'].includes(channelNetwork(c.platform)) && !post.placed?.includes(c.id))} disabled={disabled || busy} refresh={()=>setRefreshKey(n=>n+1)}/>}
    {jobs && post.status==='ready' && targets.filter(c=>
      ['vk','max','telegram'].includes(channelNetwork(c.platform)) && !post.placed?.includes(c.id)).map(c=>{
        const job=jobs.find(j=>j.revision===post.revision && j.channel_id===c.id && j.state==='queued')
        if(jobs.some(j=>j.channel_id===c.id && (['unknown','sending'].includes(j.state) || (j.state==='sent' && j.revision===post.revision))))return null
        return <div key={c.id}>{!job && <DispatchOptions channel={c} targets={targets} disabled={busy || disabled} onQueue={opts=>change(c.id,null,opts)}/>}<button type="button" className="secondary" disabled={busy || disabled} onClick={()=>change(c.id,job)}>
          {job?'Отменить доставку':'Поставить в очередь'} · {channelLabel(c)}
        </button></div>
      })}
    {post.status==='ready' && Object.values(connections??{}).some(c=>c.policyEditable) && <RubricPolicy organization={post.organization} rubric={post.tag}/>}
    <button type="button" className="secondary" disabled={busy} onClick={()=>{
      setError('');setRefreshKey(n=>n+1)
    }}>Обновить состояние доставки</button>
    {jobs?.length>0 && <ul aria-label="История доставки">{jobs.map(job=><li key={job.id}>
      {channelName(job.channel_id)} · версия {job.revision} · {['unknown','failed'].includes(job.state)?<DeliveryState state={job.state}/>:labels[job.state] ?? reason[job.cancel_reason] ?? 'Отменено'}
      {job.message_ids?.length>0 && <span> · ID сообщений: {job.message_ids.join(', ')}</span>}
      {job.external_id && !job.message_ids?.includes(job.external_id) && <span> · ID {job.external_id}</span>}
      {channels.some(c=>c.id===job.channel_id && channelNetwork(c.platform)==='vk') && /^-[1-9]\d*_[1-9]\d*$/.test(job.external_id ?? '') &&
        <a className="ml-2 underline" href={'https://vk.com/wall'+job.external_id} target="_blank" rel="noreferrer">Открыть запись VK</a>}
      {job.posted_at &&  <time dateTime={job.posted_at}> · {new Date(job.posted_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</time>}
      {job.dispatch_at && <small> · Назначено на {new Date(job.dispatch_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</small>}
      {job.after_channel && <small> · После {channelName(job.after_channel)}</small>}
      {job.publication_url && !job.publication_url.startsWith('https://vk.com/wall') && <a href={job.publication_url} target="_blank" rel="noreferrer"> Открыть публикацию</a>}
      {job.responses?.length>0 && <details><summary>Квитанции API</summary>{job.responses.map((r,i)=><div key={i}>{r.at} · {r.method} · HTTP {r.status??'ответ не получен'}<pre>{JSON.stringify(r.receipt)}</pre></div>)}</details>}
      {job.attempts?.map((a,i)=><small className="block" key={i}>Попытка {i+1} · {new Date(a.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК · {labels[a.state]??a.state} {a.detail}</small>)}
      {job.detail && <small className="block">{job.detail}</small>}
      {job.state==='unknown' && <Reconcile externalId={job.external_id ?? job.message_ids?.[0]} onSave={async data=>{
        try{await api(path+'/'+job.id+'/reconcile','POST',data)}
        finally{setRefreshKey(n=>n+1)}
      }}/>}
    </li>)}</ul>}
    {error && <p role="alert">{error}</p>}
  </details>
}

function Reconcile({externalId,onSave}){
  const [published,setPublished]=useState(false),[note,setNote]=useState(''),[id,setId]=useState(externalId ?? ''),[at,setAt]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function save(){
    setBusy(true);setError('')
    try{await onSave(published?{outcome:'published',note,externalId:id,at:new Date(at+':00+03:00').toISOString()}:{outcome:'absent',note})}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <details><summary>Записать результат сверки</summary>
    <label>Результат<select aria-label="Результат сверки" value={published?'published':'absent'} onChange={e=>setPublished(e.target.value==='published')}>
      <option value="absent">Публикация отсутствует</option><option value="published">Публикация найдена</option>
    </select></label>
    {published && <><label>ID сообщения<input value={id} onChange={e=>setId(e.target.value)}/></label>
      <label>Время размещения (МСК)<input type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label></>}
    <label>Комментарий к сверке<input value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/></label>
    <button type="button" className="secondary" disabled={busy || !note.trim() || (published && (!id.trim() || !at))} onClick={save}>Сохранить результат сверки</button>
    {error && <small role="alert">{error}</small>}
  </details>
}
export function ManualPlacement({channel,placed,disabled,workflow,primary}){
  const [publishedAt,setPublishedAt]=useState('')
  const [externalId,setExternalId]=useState('')
  const [url,setUrl]=useState('')
  const label=channelLabel(channel)
  function confirm(){
    const action={kind:'confirm',channel:channel.id}
    if(publishedAt)action.publishedAt=new Date(publishedAt+'+03:00').toISOString()
    if(externalId.trim())action.externalId=externalId.trim()
    if(url.trim())action.publicationUrl=url.trim()
    workflow(action)
  }
  return <div className="manual-channel">
    <button type="button" className={primary && !placed?'primary':'secondary'} disabled={disabled || placed} onClick={confirm}>
      {placed?'Размещение подтверждено':'Подтвердить ручное размещение'} · {label}
    </button>
    {!placed && <details><summary>Реквизиты ручной публикации · {label}</summary>
      <label>Фактическое время (МСК)<input type="datetime-local" value={publishedAt} onChange={e=>setPublishedAt(e.target.value)}/></label>
      <label>ID публикации<input maxLength={250} value={externalId} onChange={e=>setExternalId(e.target.value)}/></label>
      <label>Ссылка на публикацию<input type="url" maxLength={2048} value={url} onChange={e=>setUrl(e.target.value)}/></label>
    </details>}
  </div>
}
