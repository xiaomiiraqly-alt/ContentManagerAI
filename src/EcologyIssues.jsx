import {OpenMaterialButton} from './OpenMaterialButton'
import {useState} from 'react'
import {api} from './Access'
export function EcologyIssues({mode,event,onOpen}){
 const [settings,setSettings]=useState(null),[rows,setRows]=useState(null),[error,setError]=useState(''),[cycle,setCycle]=useState('')
 if(mode==='form')return <div><label>Шаблон цикла<select onChange={e=>setCycle(e.target.value)} defaultValue="">
  <option value="">Без цикла</option><option value={'-7 Анонс\n0 Событие\n2 Итоги'}>Анонс → мероприятие → итоги</option>
  <option value={'-1 Загадка\n0 Ответ'}>Загадка → ответ</option></select></label>
  <label>Части цикла, по одной на строку: сдвиг в днях и заголовок<textarea name="cycle" value={cycle} onChange={e=>setCycle(e.target.value)} placeholder="-3 Анонс"/></label></div>
 const path='/organizations/'+event.org_id+'/ecology/'+event.id+'/series'
 async function load(create){try{if(create)await api(path,'POST',{});setRows(await api(path));setSettings(await api(path+'/settings'));setError('')}catch(e){setError(e.message)}}
 return <details onToggle={e=>{if(e.currentTarget.open)load(false)}}><summary>Выпуски события</summary>
  {settings && <button type="button" onClick={async()=>{try{await api(path+'/automatic','PUT',{revision:settings.revision,enabled:!settings.automatic});await load(false)}catch(e){setError(e.message)}}}>
   {settings.automatic?'Отключить автоподготовку':'Включить автоподготовку'}</button>}
  <button type="button" onClick={()=>load(true)}>Подготовить выпуски по правилу</button>
  {rows?.map(r=><OpenMaterialButton key={r.id} id={r.id} onOpen={onOpen}>{r.day} · {r.title}</OpenMaterialButton>)}
  {rows?.length===0 && <p>Подготовленных выпусков нет.</p>}{error && <p role="alert">{error}</p>}</details>
}
