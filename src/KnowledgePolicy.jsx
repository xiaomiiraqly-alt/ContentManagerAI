import {useEffect,useState} from 'react'
import {api} from './Access'
import {todayKey} from './calendar'

const categories={species:'Виды растений и животных',protection:'Охранные статусы',territory:'ООПТ',law:'Нормативные акты',position:'Должности',organization:'Организации',date:'Даты'}
const blank=()=>({id:crypto.randomUUID(),kind:'species',name:'',information:'',url:'',checkedOn:todayKey(),validUntil:'',revision:0})
export function DocumentPolicy({document,organization,organizations,onSaved}){
  const [values,setValues]=useState({...document}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const field=(key,value)=>setValues(old=>({...old,[key]:value}))
  async function save(){
    setBusy(true);setMessage('')
    try{
      await api('/organizations/'+encodeURIComponent(organization.id)+'/knowledge-documents/'+document.id+'/policy','PUT',
        {revision:document.policyRevision,sourceDate:values.sourceDate||null,note:values.note,validUntil:values.validUntil||null,state:values.state,sharedWith:values.sharedWith})
      onSaved()
    }catch(error){setMessage(error.message)}finally{setBusy(false)}
  }
  return <details><summary>Действие документа и доступ учреждений</summary><fieldset disabled={busy}>
    <label>Сведения об источнике<input value={values.note} maxLength={1000} onChange={e=>field('note',e.target.value)}/></label>
    <label>Дата документа<input type="date" value={values.sourceDate||''} onChange={e=>field('sourceDate',e.target.value)}/></label>
    <label>Действует по<input type="date" value={values.validUntil||''} onChange={e=>field('validUntil',e.target.value)}/></label>
    <label>Статус<select value={values.state} onChange={e=>field('state',e.target.value)}><option value="current">Действует</option><option value="archived">Архив</option></select></label>
    {organizations.filter(o=>o.id!==organization.id && o.role==='admin').map(o=><label key={o.id}><input type="checkbox" checked={values.sharedWith.includes(o.id)}
      onChange={e=>field('sharedWith',e.target.checked?[...values.sharedWith,o.id]:values.sharedWith.filter(id=>id!==o.id))}/>Открыть доступ {o.name}</label>)}
    <button type="button" className="secondary" onClick={save}>Сохранить настройки документа</button></fieldset>
    {message && <p role="alert">{message}</p>}</details>
}
export function ReferenceLibrary({organization}){
  const [rows,setRows]=useState([]),[form,setForm]=useState(blank),[error,setError]=useState(''),[revision,refresh]=useState(0),[busy,setBusy]=useState(false)
  const base='/organizations/'+encodeURIComponent(organization.id)+'/knowledge-references'
  useEffect(()=>{let active=true;api(base).then(values=>{if(active)setRows(values)}).catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[base,revision])
  async function save(e){
    e.preventDefault();setBusy(true);setError('')
    try{
      const {id,expired,...values}=form
      await api(base+'/'+id,'PUT',{...values,validUntil:values.validUntil||null})
      setForm(blank());refresh(n=>n+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const field=(name,value)=>setForm(old=>({...old,[name]:value})),editable=['editor','approver','admin'].includes(organization.role)
  return <details><summary>Предметные справочники учреждения</summary>
    <ul>{rows.map(row=><li key={row.id}><strong>{row.name}</strong> · {categories[row.kind]} · {row.checkedOn}{row.expired && ' · Истёк срок проверки'}
      <p>{row.information}</p><a href={row.url} target="_blank" rel="noopener noreferrer">Источник сведений</a>
      {editable && <button type="button" className="secondary" onClick={()=>setForm({...row,validUntil:row.validUntil||''})}>Изменить запись</button>}</li>)}</ul>
    {editable && <form onSubmit={save}><fieldset disabled={busy}><label>Раздел справочника<select value={form.kind} onChange={e=>field('kind',e.target.value)}>{Object.entries(categories).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      <label>Название записи<input required maxLength={180} value={form.name} onChange={e=>field('name',e.target.value)}/></label>
      <label>Проверенные сведения<textarea required maxLength={3000} value={form.information} onChange={e=>field('information',e.target.value)}/></label>
      <label>URL первоисточника<input required type="url" value={form.url} onChange={e=>field('url',e.target.value)}/></label>
      <label>Дата проверки<input required type="date" value={form.checkedOn} onChange={e=>field('checkedOn',e.target.value)}/></label>
      <label>Проверить повторно после<input type="date" min={form.checkedOn} value={form.validUntil} onChange={e=>field('validUntil',e.target.value)}/></label>
      <button className="secondary">Сохранить справочную запись</button>{form.revision>0 && <button type="button" onClick={()=>setForm(blank())}>Новая запись</button>}</fieldset></form>}
    {error && <p role="alert">{error}</p>}</details>
}
