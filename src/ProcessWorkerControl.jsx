import {useEffect,useState} from 'react'
import {api} from './Access'

const path='/process-worker-control'

const operations={generation:'Генерация',monitoring:'Мониторинг',planning:'Планирование',batches:'Пакеты',delivery:'Доставка'}
function Switches(){
  const [data,setData]=useState(null),[scope,setScope]=useState(''),[revision,setRevision]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let live=true
    api(path+'/switches').then(value=>{if(live)setData(value)}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[revision])
  const selected=data?.scopes.find(s=>s.kind+'/'+s.id===scope)||data?.scopes[0]
  async function toggle(operation,rule){
    setBusy(true);setError('')
    try{await api(path+'/switches','PUT',{kind:selected.kind,id:selected.id,operation,revision:rule?.revision||0,enabled:rule?.enabled===false})}
    catch(cause){setError(cause.message)}finally{setRevision(n=>n+1);setBusy(false)}
  }
  return <>{error && <p role="alert">{error}</p>}{selected && <fieldset disabled={busy}><legend>Разрешённые действия</legend>
    <label>Область действия<select value={selected.kind+'/'+selected.id} onChange={e=>setScope(e.target.value)}>
      {data.scopes.map(s=><option key={s.kind+'/'+s.id} value={s.kind+'/'+s.id}>{s.title}</option>)}</select></label>
    {Object.entries(operations).filter(([id])=>selected.kind==='channel'?id==='delivery':selected.kind==='scenario'?['batches','generation'].includes(id):true).map(([id,title])=>{
      const rule=data.rules.find(r=>r.scope_id===selected.id && r.scope_type===selected.kind && r.operation===id)
      return <label key={id}><input type="checkbox" checked={rule?.enabled!==false} onChange={()=>toggle(id,rule)}/>{title}</label>
    })}</fieldset>}</>
}

export function ProcessWorkerControl(){
  const [control,setControl]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    api(path).then(row=>{if(active)setControl(row)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[])
  async function toggle(){
    setBusy(true)
    setError('')
    try{
      setControl(await api(path,'PUT',{paused:!control.paused,revision:control.revision}))
    }catch(cause){
      setError(cause.message)
      if(cause.status===409||cause.status===403){
        try{setControl(await api(path))}catch(refreshError){setError(refreshError.message)}
      }
    }finally{setBusy(false)}
  }
  return <section className="analysis-panel mt-4" aria-label="Автоматизация учреждений">
    <h2>Автоматизация учреждений</h2><Switches/>
    <p>Пауза останавливает запуск новых пакетов, фоновых ИИ-этапов, автономного планирования и предложений по правилам передачи во всех учреждениях. Уже начатые запросы могут завершиться.</p>
    {control && <><p role="status">{control.paused?'Автоматизация приостановлена':'Автоматизация разрешена'}</p>
      {control.editable && <button className="secondary" type="button" disabled={busy} onClick={toggle}>
        {control.paused?'Возобновить автоматизацию':'Приостановить автоматизацию'}
      </button>}</>}
    {error && <p role="alert">{error}</p>}
  </section>
}
