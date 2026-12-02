import {useEffect,useState} from 'react'
import {api} from './Access'
import {DeliveryState} from './DeliveryState'
import {platforms} from './calendar'

export function DeliveryControl(){
  const [control,setControl]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    api('/delivery-control').then(row=>{if(active)setControl(row)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[])
  async function toggle(){
    setBusy(true);setError('')
    try{setControl(await api('/delivery-control','PUT',{revision:control.revision,paused:!control.paused}))}
    catch(e){setError(e.message)}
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
    {error && <p role="alert">{error}</p>}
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
        if(current)setConnections(Object.fromEntries(rows.map(row=>[row.id,row.state])))
      }catch{if(current)setConnections({})}
      if(current)timer=setTimeout(refresh,30000)
    }
    setConnections(null);refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[open,post.organization])
  const path='/posts/'+post.id+'/deliveries'
  useEffect(()=>{
    let active=true
    api(path).then(rows=>{if(active)setJobs(rows)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[path,post.revision])
  async function change(channel,job){
    setBusy(true);setError('')
    try{
      if(job)await api(path+'/'+job.id+'/cancel','POST',{})
      else await api(path,'POST',{channel,revision:post.revision})
      setJobs(await api(path))
    }catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  const channelName=id=>platforms[channels.find(c=>c.id===id)?.platform] ?? id
  const labels={queued:'В очереди',sending:'Отправляется',sent:'Опубликовано',manual:'Ручная выдача'}
  const reason={user:'Отменено редакцией',manual_placement:'Снято после ручного размещения',version_changed:'Снято после изменения материала'}
  if(post.status!=='ready' && !jobs?.length && !error)return null
  return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>Очередь доставки</summary>
    {connections && <ul aria-label="Подключения каналов">{channels.filter(c=>c.org_id===post.organization && post.platforms.includes(c.platform)).map(c=>
      <li key={c.id}>{platforms[c.platform]} · {connections[c.id]==='configured'?'Обработчик настроен':
        connections[c.id]==='manual'?'Ручное размещение':'Нет актуальных сведений об обработчике'}</li>)}</ul>}
    <p>Ожидающие задания можно отменить до начала отправки.</p>
    {jobs && post.status==='ready' && channels.filter(c=>c.org_id===post.organization && post.platforms.includes(c.platform) &&
      ['vk','max','telegram'].includes(c.platform) && !post.placed?.includes(c.id)).map(c=>{
        const job=jobs.find(j=>j.revision===post.revision && j.channel_id===c.id && j.state==='queued')
        if(jobs.some(j=>j.channel_id===c.id && (['unknown','sending'].includes(j.state) || (j.state==='sent' && j.revision===post.revision))))return null
        return <button key={c.id} type="button" className="secondary" disabled={busy || disabled} onClick={()=>change(c.id,job)}>
          {job?'Отменить доставку':'Поставить в очередь'} · {platforms[c.platform]}
        </button>
      })}
    {jobs?.length>0 && <button type="button" className="secondary" disabled={busy} onClick={async()=>{
      setBusy(true);setError('')
      try{setJobs(await api(path))}catch(e){setError(e.message)}finally{setBusy(false)}
    }}>Обновить состояние доставки</button>}
    {jobs?.length>0 && <ul aria-label="История доставки">{jobs.map(job=><li key={job.id}>
      {channelName(job.channel_id)} · версия {job.revision} · {['unknown','failed'].includes(job.state)?<DeliveryState state={job.state}/>:labels[job.state] ?? reason[job.cancel_reason] ?? 'Отменено'}
      {job.message_ids?.length>0 && <span> · ID сообщений: {job.message_ids.join(', ')}</span>}
      {job.external_id && !job.message_ids?.includes(job.external_id) && <span> · ID {job.external_id}</span>}
      {channels.some(c=>c.id===job.channel_id && c.platform==='vk') && /^-[1-9]\d*_[1-9]\d*$/.test(job.external_id ?? '') &&
        <a className="ml-2 underline" href={'https://vk.com/wall'+job.external_id} target="_blank" rel="noreferrer">Открыть запись VK</a>}
      {job.posted_at &&  <time dateTime={job.posted_at}> · {new Date(job.posted_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</time>}
      {job.detail && <small className="block">{job.detail}</small>}
      {job.state==='unknown' && <Reconcile externalId={job.external_id ?? job.message_ids?.[0]} onSave={async data=>{
        await api(path+'/'+job.id+'/reconcile','POST',data)
        setJobs(await api(path))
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