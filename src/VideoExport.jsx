import {useEffect,useState} from 'react'
import {VideoTimeline} from './VideoTimeline'
import {api} from './Access'

const products={
  clip:{label:'Видеофрагмент MP4',extension:'mp4'},
  cover:{label:'Обложка JPEG',extension:'jpg'},
  captions:{label:'Встроенные субтитры WebVTT',extension:'vtt'}
}

export default function VideoExport({id,organization,onAttach}) {
  const [options,setOptions]=useState({})
  const [kind,setKind]=useState('clip')
  const [start,setStart]=useState('0')
  const [end,setEnd]=useState('10')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const path='/assets/'+encodeURIComponent(id)+'/video-jobs'
  const [jobs,setJobs]=useState([])
  const [open,setOpen]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const [listError,setListError]=useState('')
  useEffect(()=>{
    if(!open) return
    let active=true,timer
    async function readJobs() {
      try {
        const rows=await api(path)
        if(!active) return
        setJobs(rows)
        setListError('')
        if(rows.some(row=>row.state==='queued')) timer=setTimeout(readJobs,5000)
      } catch(error) {
        if(active) {
          setListError(error.message)
          timer=setTimeout(readJobs,15000)
        }
      }
    }
    readJobs()
    return ()=>{active=false;clearTimeout(timer)}
  },[open,path,refresh])
  async function enqueue(params) {
    setBusy(true)
    try {
      const job=await api(path,'POST',params)
      setMessage(job.state==='ready'?'Файл уже готов к скачиванию.':'Задание в очереди. Пост можно закрыть.')
      setRefresh(previous=>previous+1)
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  async function download() {
    const from=Number(start),to=Number(end)
    if(!start.trim() || !Number.isFinite(from) || from<0 ||
      (kind!=='cover' && (!end.trim() || !Number.isFinite(to) || to<=from || to-from>120))) {
      setMessage('Укажите начало и конец фрагмента длительностью до 120 секунд.')
      return
    }
    await enqueue({kind,start:from,end:kind==='cover'?from:to,options})
  }
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Подготовить видео</summary>
    <fieldset disabled={busy}>
      <label>Файл для скачивания<select value={kind} onChange={event=>setKind(event.target.value)}>
        {Object.entries(products).map(([key,item])=><option key={key} value={key}>{item.label}</option>)}
      </select></label>
      <label>{kind==='cover'?'Время кадра, с':'Начало фрагмента, с'}<input type="number" min="0" step="0.001" value={start} onChange={event=>setStart(event.target.value)}/></label>
      {kind!=='cover' && <label>Конец фрагмента, с<input type="number" min="0" step="0.001" value={end} onChange={event=>setEnd(event.target.value)}/></label>}
      <VideoTimeline id={id} organization={organization} options={options} setOptions={setOptions} start={start} end={end} onStart={(s,e)=>{setStart(String(s));setEnd(String(e))}}/>
      <button type="button" className="secondary" onClick={download}>{busy?'Сохранение…':'Поставить в очередь'}</button>
    </fieldset>
    {listError && <small role="alert">{listError}</small>}
    {jobs.length>0 && <ul aria-label="Задания обработки видео">{jobs.map(job=>{
      const from=Number(job.start_ms)/1000,to=Number(job.end_ms)/1000
      return <li key={job.id}>
        {products[job.kind].label} · {from}{job.kind==='cover'?'':'–'+to} с · {' '}
        {job.state==='ready'
          ? <><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{
              const asset=await api(path+'/'+job.id+'/attach','POST',{})
              if(asset.state==='clean' && onAttach){onAttach({id:asset.id,name:asset.name,caption:''});setMessage('Результат выбран для вложения.')}
              else setMessage(asset.state==='quarantine'?'Экспорт сохранён в медиатеку. Повторите после проверки карантина.':'Результат доступен в медиатеке.')
            }catch(e){setMessage(e.message)}finally{setBusy(false)}}}>В медиатеку и вложения</button> <a href={'/api'+path+'/'+job.id+'/download'} download>Скачать</a></>
          : job.state==='queued' ? 'В очереди или обработке'
          : job.state==='cancelled'?'Отменено': <>{job.error} <button type="button" disabled={busy} onClick={()=>enqueue({kind:job.kind,start:from,end:to,options:job.options??{}})}>Повторить</button></>}
      </li>
    })}</ul>}
    {message && <small role="status">{message}</small>}
  </details>
}
