import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

const labels={queued:'В очереди',running:'Выполняется',failed:'Ошибка',cancelled:'Отменено',done:'Завершено'}

export function ArchiveImports({path,submitted,onArchiveChanged}){
  const [jobs,setJobs]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0)
  const previous=useRef(new Map()),notify=useRef(onArchiveChanged)
  notify.current=onArchiveChanged
  useEffect(()=>{
    let live=true,timer
    async function read(){
      try{
        const rows=await api(path)
        if(!live)return
        setJobs(rows);setError('')
        if(rows.some(row=>row.processed>0 && previous.current.get(row.id)!==row.processed))notify.current()
        previous.current=new Map(rows.map(row=>[row.id,row.processed]))
        if(rows.some(row=>row.state==='queued'||row.state==='running'))timer=setTimeout(read,4000)
      }catch(e){
        if(live){setError(e.message);if(!e.status||e.status>=500)timer=setTimeout(read,10000)}
      }
    }
    read()
    return ()=>{live=false;clearTimeout(timer)}
  },[path,submitted,refresh])
  async function change(job,action){
    setBusy(true)
    try{await api(path+'/'+job.id,'POST',{action});setError('');setRefresh(value=>value+1)}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  if(!jobs.length && !error)return null
  return <section aria-label="Фоновые импорты архива"><h3>Импорт файлов</h3>
    {error && <p role="alert">{error}</p>}
    <ul>{jobs.map(job=><li key={job.id}>
      <strong>{job.file_name}</strong><p>{labels[job.state]} · обработано {job.processed} из {job.total}</p>
      <progress aria-label={'Прогресс '+job.file_name} value={job.processed} max={job.total}/>
      <p>Добавлено: {job.added}. Уже в архиве: {job.duplicates}.</p>
      {job.error && <p>{job.error}</p>}
      {job.state==='failed' && <button type="button" className="secondary" disabled={busy}
        onClick={()=>change(job,'retry')}>Продолжить с сохранённой позиции</button>}
      {['queued','running','failed'].includes(job.state) && <button type="button" className="secondary" disabled={busy}
        onClick={()=>change(job,'cancel')}>Отменить оставшуюся часть</button>}
    </li>)}</ul>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setRefresh(value=>value+1)}>Обновить список импортов</button>
  </section>
}
