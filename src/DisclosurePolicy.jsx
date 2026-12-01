import {useEffect,useState} from 'react'
import {api} from './Access'

const labels={personal:'Персональные данные',minor:'Несовершеннолетние',restricted:'Служебные сведения',habitat:'Места обитания уязвимых видов'}
function Fields({value,flags,change}){
  return <><label>Допустимая обработка<select value={value??'internal'} onChange={e=>change(e.target.value,flags)}>
    <option value="internal">Только локальная обработка</option><option value="public">Допускается внешняя обработка</option>
    <option value="restricted">Ограниченный доступ, выпуск запрещён</option></select></label>
    {Object.entries(labels).map(([key,title])=><label key={key}><input type="checkbox" checked={flags.includes(key)}
      onChange={e=>change(value??'internal',e.target.checked?[...flags,key]:flags.filter(f=>f!==key))}/>{title}</label>)}</>
}
export function AssetPolicy({id}){
  const [record,setRecord]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const base='/assets/'+id+'/policy'
  async function load(){try{setRecord(await api(base));setError('')}catch(e){setError(e.message)}}
  async function change(dataClass,flags){setBusy(true);try{setRecord(await api(base,'PUT',{dataClass,flags,revision:record.revision}));setError('')}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <details onToggle={e=>{if(e.currentTarget.open)load()}}><summary>Ограничения исходного файла</summary>
    {record&&<fieldset disabled={busy||record.role==='viewer'}><Fields value={record.dataClass} flags={record.flags} change={change}/></fieldset>}{error&&<p role="alert">{error}</p>}</details>
}
export function DisclosurePolicy({id,revision,draft,onChange,canDecide}){
  const [state,setState]=useState(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[open,setOpen]=useState(false)
  const base='/posts/'+id+'/disclosure'
  useEffect(()=>{
    let live=true
    if(open&&revision)api(base).then(r=>{if(live){setState(r);setError('')}}).catch(e=>{if(live)setError(e.message)})
    else setState(null)
    return ()=>{live=false}
  },[base,revision,open])
  async function decide(){
    try{setState(await api(base,'POST',{digest:state.digest,reason,revision:state.revision}));setReason('');setError('')}
    catch(e){setError(e.message)}
  }
  return <details className="wide" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Допуск к обработке и публикации</summary>
    <Fields value={draft.dataClass} flags={draft.sensitivityFlags??[]} change={onChange}/>
    {state?.restricted&&<p>Публикация заблокирована ограничениями материала или исходного файла.</p>}
    {state?.flags.length>0&&<p>Проверить перед выпуском — {state.flags.map(f=>labels[f]).join(', ')}.</p>}
    {state?.decision&&<p>Решение сохранил {state.decision.login}. {state.decision.reason}</p>}
    {canDecide&&state&&!state.restricted&&state.flags.length>0&&!state.decision&&<><label>Основание допуска сохранённой версии<textarea value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
      <button type="button" disabled={reason.trim().length<4} onClick={decide}>Зафиксировать решение</button></>}
    {error&&<p role="alert">{error}</p>}</details>
}
