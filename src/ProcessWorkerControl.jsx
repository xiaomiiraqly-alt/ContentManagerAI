import {useEffect,useState} from 'react'
import {api} from './Access'

const path='/process-worker-control'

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
  return <section className="analysis-panel mt-4" aria-label="Автоматизация организаций">
    <h2>Автоматизация организаций</h2>
    <p>Пауза останавливает новые пакеты, фоновые ИИ-этапы и планирование во всех организациях. Уже начатые запросы могут завершиться.</p>
    {control && <><p role="status">{control.paused?'Автоматизация приостановлена':'Автоматизация разрешена'}</p>
      {control.editable && <button className="secondary" type="button" disabled={busy} onClick={toggle}>
        {control.paused?'Возобновить автоматизацию':'Приостановить автоматизацию'}
      </button>}</>}
    {error && <p role="alert">{error}</p>}
  </section>
}
