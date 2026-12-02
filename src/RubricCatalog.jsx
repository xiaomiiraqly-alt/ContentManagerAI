import {useState} from 'react'
import {FieldList} from './EditorialCatalog'
import {api} from './Access'

const states={active:'Действует',disabled:'Отключена',archived:'В архиве'}

function RubricEntry({row,onSaved}){
  const [name,setName]=useState(row.name),[signature,setSignature]=useState(row.signature)
  const [details,setDetails]=useState(row.details||{})
  const [state,setState]=useState(row.state),[busy,setBusy]=useState(false)
  async function save(event){
    event.preventDefault()
    setBusy(true)
    try{
      const updated=await api('/rubrics/'+row.id,'PATCH',{name,signature,state,details,revision:row.revision})
      onSaved(updated,name===row.name && state===row.state?'Подпись сохранена':'Рубрика сохранена')
    }catch(error){onSaved(null,error.message)}
    finally{setBusy(false)}
  }
  return <form className="fields" onSubmit={save}>
    <fieldset disabled={busy} className="wide grid gap-2"><legend>{row.name}</legend>
      <label>Название рубрики<input value={name} onChange={e=>setName(e.target.value)} required maxLength={120}/></label>
      <label>Подпись · {row.name}<input value={signature} onChange={e=>setSignature(e.target.value)} maxLength={500}/></label>
      <label>Состояние рубрики<select value={state} onChange={e=>setState(e.target.value)}>
        {Object.entries(states).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <details><summary>Оформление, планирование и требования рубрики</summary><FieldList kind="rubric" value={details} onChange={setDetails}/></details>
      <button className="secondary">{name===row.name && state===row.state?'Сохранить подпись':'Сохранить изменения'} · {row.name}</button>
    </fieldset>
  </form>
}

export function RubricCatalog({org,rubrics,onSaved}){
  const entries=rubrics.filter(row=>row.org_id===org.id)
  const [filter,setFilter]=useState('active'),[message,setMessage]=useState('')
  const [copy,setCopy]=useState(true),[source,setSource]=useState(''),[signature,setSignature]=useState(null)
  const [busy,setBusy]=useState(false)
  const original=entries.find(row=>row.id===source) ?? entries.find(row=>row.name==='Новости') ?? entries[0]
  const copying=copy && Boolean(original)
  const visible=entries.filter(row=>row.state===filter)
  function changed(row,notice){
    if(row)onSaved('rubrics',row)
    setMessage(notice)
  }
  async function submit(event){
    event.preventDefault()
    const form=event.currentTarget
    setBusy(true)
    try{
      const fields=Object.fromEntries(new FormData(form))
      const row=await api('/organizations/'+org.id+'/rubrics','POST',{
        name:fields.name,signature:fields.signature,...(copying?{source:original.name}:{})
      })
      changed(row,'Рубрика добавлена')
      form.reset();setSignature(null);setFilter('active')
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <details><summary>Каталог рубрик</summary>
    <label>Показать рубрики<select value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="active">Действующие</option><option value="disabled">Отключённые</option><option value="archived">Архив</option>
    </select></label>
    {visible.map(row=><RubricEntry key={row.id+'/'+row.revision} row={row} onSaved={changed}/>)}
    {!visible.length && <p>В этом списке пока нет рубрик.</p>}
    <form className="fields" onSubmit={submit}><fieldset disabled={busy} className="wide grid gap-2">
      <legend>Добавить рубрику</legend>
      <label>Способ создания<select value={copying?'copy':'new'} onChange={e=>{setCopy(e.target.value==='copy');setSignature(null)}}>
        {entries.length>0 && <option value="copy">Копия рубрики</option>}<option value="new">Новая рубрика</option>
      </select></label>
      {copying && <label>Исходная рубрика<select value={original.name} onChange={e=>{
        setSource(entries.find(row=>row.name===e.target.value)?.id);setSignature(null)
      }}>{entries.map(row=><option key={row.id} value={row.name}>{row.name}</option>)}</select></label>}
      <label>{copying?'Название копии':'Название новой рубрики'}<input name="name" required maxLength={120}/></label>
      <label>Подпись рубрики<input name="signature" value={signature??(copying?original.signature:'')} maxLength={500} onChange={e=>setSignature(e.target.value)}/></label>
      <button className="secondary">{copying?'Создать копию рубрики':'Создать рубрику'}</button>
    </fieldset></form>
    <span role="status">{message}</span>
  </details>
}
