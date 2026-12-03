import {OpenMaterialButton} from './OpenMaterialButton'
import {FactNotices} from './FactNotices'
import {ProductionTasks} from './ProductionTasks'
import {TaskNavigation} from './TaskNavigation'
import {useEffect,useState} from 'react'
import {api} from './Access'

const labels={
  assignment:'Назначена доработка',
  'revision-overdue':'Истёк срок доработки',
  approval:'Ожидает согласования',
  'preparation-overdue':'Истёк срок подготовки',
  'placement-overdue':'Размещение просрочено'
}

export function MaterialNotifications({organization,onMaterial,section}){
  return <section aria-labelledby="notifications-title"><h1 id="notifications-title">Уведомления</h1>
    <TaskNavigation label="Виды уведомлений" section={section} links={[['#notifications','По материалам'],['#notifications/tasks','Мои задания'],['#notifications/facts','Изменения фактов']]}/>
    {section==='#notifications/tasks'?<ProductionTasks organization={organization} onMaterial={onMaterial}/>:
      section==='#notifications/facts'?<FactNotices organization={organization} onMaterial={onMaterial}/>:
      <NotificationList organization={organization} onMaterial={onMaterial}/>}
  </section>
}
function NotificationList({organization,onMaterial}){
  const [result,setResult]=useState(null)
  const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    let active=true,timer
    async function load(){
      try{
        const data=await api('/material-notifications?'+new URLSearchParams({organization}))
        if(active)setResult({organization,...data})
      }catch(e){if(active)setResult({organization,error:e.message})}
      if(active)timer=setTimeout(load,60000)
    }
    load()
    return ()=>{active=false;clearTimeout(timer)}
  },[organization,refresh])
  async function mark(row){
    setBusy(true);setError('')
    try{await api('/material-notifications/read','PUT',{material:row.material,kind:row.kind,occurrence:row.occurrence})}
    catch(e){setError(e.message)}
    finally{setRefresh(n=>n+1);setBusy(false)}
  }
  const current=result?.organization===organization?result:null
  return <section aria-label="По материалам">
    {current?.error && <p role="alert">{current.error}</p>}
    {!current && <p role="status">Загрузка…</p>}
    {current?.rows && (current.rows.length?<ul className="notice-list">{current.rows.map(row=><li key={row.material+'/'+row.kind}>
      <div className="notice-copy"><OpenMaterialButton id={row.material} onOpen={onMaterial}>{row.title || 'Открыть материал'}</OpenMaterialButton>
        <p>{labels[row.kind]} · {row.organizationName}{row.due && <> · <time dateTime={row.due}>{row.due}</time></>}</p>
      </div>
      <button type="button" className="secondary" disabled={busy} onClick={()=>mark(row)}>Отметить прочитанным</button>
    </li>)}</ul>:<p>Новых уведомлений нет.</p>)}
    {current?.hasMore && <p>Показаны первые 50. После отметки прочитанных появятся следующие.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="secondary" onClick={()=>setRefresh(n=>n+1)}>Обновить уведомления</button>
  </section>
}
