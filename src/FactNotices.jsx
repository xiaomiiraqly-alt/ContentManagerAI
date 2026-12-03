import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useState} from 'react'
import {api} from './Access'
export function FactNotices({organization,onMaterial}){
 const [rows,setRows]=useState([]),[error,setError]=useState('')
 useEffect(()=>{let active=true
  const load=()=>api('/fact-notices?'+new URLSearchParams({organization})).then(x=>{if(active)setRows(x)}).catch(e=>{if(active)setError(e.message)})
  load();const timer=setInterval(load,60000);return ()=>{active=false;clearInterval(timer)}
 },[organization])
 return <section><h2>Изменения использованных фактов</h2>{rows.map(r=><article key={r.id}>
  <strong>{r.title}</strong><p>{r.conflict}</p>{r.status==='published' && <p>Проверьте размещённые версии и подготовьте исправление в каналах.</p>}
  <OpenMaterialButton id={r.material} onOpen={onMaterial}>Открыть затронутый материал</OpenMaterialButton>
  <button type="button" onClick={async()=>{try{await api('/fact-notices/'+r.id+'/review','POST',{});setRows(rows.filter(x=>x.id!==r.id))}catch(e){setError(e.message)}}}>Отметить проверенным</button></article>)}
  {!rows.length && <small>Новых изменений нет.</small>}{error && <p role="alert">{error}</p>}</section>
}
