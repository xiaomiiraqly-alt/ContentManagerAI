import {useRef,useState} from 'react'
import {ChevronDown,Plus} from 'lucide-react'
import {FieldList} from './EditorialCatalog'
import {editorialFields} from './editorial-fields'
import {api} from './Access'

const states={active:'Действующие',disabled:'Отключённые',archived:'Архив'}

function RubricEditor({row,onSaved,onCancel}){
  const [name,setName]=useState(row.name),[signature,setSignature]=useState(row.signature)
  const [details,setDetails]=useState(row.details||{})
  const [state,setState]=useState(row.state),[busy,setBusy]=useState(false),[error,setError]=useState('')
  async function save(event){
    event.preventDefault()
    setBusy(true);setError('')
    try{
      const updated=await api('/rubrics/'+row.id,'PATCH',{name,signature,state,details,revision:row.revision})
      onSaved(updated,'Изменения сохранены.')
    }catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  return <form onSubmit={save}><fieldset disabled={busy} className="catalog-form">
    <legend>Изменить рубрику</legend>
    <label>Название рубрики<input value={name} onChange={e=>setName(e.target.value)} required maxLength={120}/></label>
    <label>Подпись рубрики<input value={signature} onChange={e=>setSignature(e.target.value)} maxLength={500}/></label>
    <label>Состояние рубрики<select value={state} onChange={e=>setState(e.target.value)}>
      <option value="active">Действует</option><option value="disabled">Временно отключена</option>
    </select></label>
    <FieldList kind="rubric" value={details} onChange={setDetails}/>
    {error && <p role="alert">{error}</p>}
    <div className="catalog-actions"><button className="primary">Сохранить изменения</button>
      <button type="button" className="secondary" onClick={onCancel}>Отмена</button></div>
  </fieldset></form>
}

function RubricCard({row,onSaved}){
  const [editing,setEditing]=useState(false),[removing,setRemoving]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const archived=row.state==='archived'
  async function changeState(state){
    setBusy(true);setError('')
    try{
      const updated=await api('/rubrics/'+row.id,'PATCH',{state,revision:row.revision})
      onSaved(updated,archived?'Рубрика восстановлена.':'Рубрика перемещена в архив.')
    }catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  if(editing)return <RubricEditor row={row} onCancel={()=>setEditing(false)} onSaved={(updated,notice)=>{
    setEditing(false);onSaved(updated,notice)
  }}/>
  const {description,...details}=row.details||{}
  const fields=Object.entries(editorialFields.rubric).filter(([id])=>details[id])
  return <>
    {description && <p className="rubric-description">{description}</p>}
    <dl className="rubric-properties"><div><dt>Подпись</dt><dd>{row.signature||'Не задана'}</dd></div>
      {fields.map(([id,label])=><div key={id}><dt>{label}</dt><dd>{id==='approval' && details[id]==='review'?'Обязательно передать на проверку':details[id]}</dd></div>)}
    </dl>
    {removing?<div className="rubric-removal"><p>Убрать «{row.name}» из списка для новых постов? В существующих публикациях рубрика сохранится. Её можно восстановить из архива.</p>
      <div className="catalog-actions"><button type="button" className="secondary" disabled={busy} onClick={()=>changeState('archived')}>Переместить в архив</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>setRemoving(false)}>Отмена</button></div></div>:
    <div className="catalog-actions">{archived?<button type="button" className="secondary" disabled={busy} onClick={()=>changeState('active')}>Восстановить рубрику</button>:<>
      <button type="button" className="secondary" onClick={()=>setEditing(true)}>Редактировать</button>
      <button type="button" className="rubric-remove" onClick={()=>setRemoving(true)}>Удалить рубрику</button>
    </>}</div>}
    {error && <p role="alert">{error}</p>}
  </>
}

function NewRubric({org,entries,onSaved,onCancel}){
  const [source,setSource]=useState(''),[signature,setSignature]=useState(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const original=entries.find(row=>row.id===source)
  async function submit(event){
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    setBusy(true);setError('')
    try{
      const row=await api('/organizations/'+org.id+'/rubrics','POST',{
        name:fields.get('name'),signature:fields.get('signature'),...(original?{source:original.name}:{})
      })
      onSaved(row)
    }catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  return <form onSubmit={submit} className="rubric-new"><fieldset disabled={busy} className="catalog-form"><legend>Новая рубрика</legend>
    <label>Название новой рубрики<input name="name" required maxLength={120} autoFocus/></label>
    {entries.length>0 && <label>Скопировать настройки из рубрики<select value={source} onChange={e=>{setSource(e.target.value);setSignature(null)}}>
      <option value="">Начать с пустой рубрики</option>{entries.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
    <label>Подпись рубрики<input name="signature" value={signature??(original?.signature||'')} maxLength={500} onChange={e=>setSignature(e.target.value)}/></label>
    {error && <p role="alert">{error}</p>}
    <div className="catalog-actions"><button className="primary">Создать рубрику</button><button type="button" className="secondary" onClick={onCancel}>Отмена</button></div>
  </fieldset></form>
}

export function RubricCatalog({org,rubrics,onSaved}){
  const entries=rubrics.filter(row=>row.org_id===org.id).sort((a,b)=>a.name.localeCompare(b.name,'ru'))
  const [filter,setFilter]=useState('active'),[query,setQuery]=useState(''),[expanded,setExpanded]=useState(null)
  const [creating,setCreating]=useState(false),[message,setMessage]=useState('')
  const addButton=useRef(null)
  const group=entries.filter(row=>row.state===filter)
  const visible=group.filter(row=>row.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))
  function changed(row,notice){
    onSaved('rubrics',row);setMessage(notice)
    if(row.state!==filter)setExpanded(null)
  }
  return <div className="rubric-catalog">
    <div className="rubric-toolbar"><label>Найти рубрику<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Название рубрики"/></label>
      <button type="button" className="primary" ref={addButton} aria-expanded={creating} onClick={()=>{setMessage('');setCreating(!creating)}}><Plus size={16} aria-hidden="true"/>Добавить рубрику</button></div>
    {creating && <NewRubric org={org} entries={entries} onCancel={()=>{setCreating(false);addButton.current?.focus()}} onSaved={row=>{
      onSaved('rubrics',row);setMessage('Рубрика добавлена.');setCreating(false);setFilter('active');setQuery('');setExpanded(row.id)
      addButton.current?.focus()
    }}/>}
    <nav className="catalog-navigation" aria-label="Состояние рубрик">{Object.entries(states).map(([id,label])=><button type="button" key={id}
      aria-pressed={filter===id} onClick={()=>{setFilter(id);setQuery('');setMessage('')}}>{label} <span>{entries.filter(row=>row.state===id).length}</span></button>)}</nav>
    {message && <p role="status">{message}</p>}
    {visible.length?<ul className="rubric-list">{visible.map(row=>{
      const open=expanded===row.id
      return <li key={row.id} className={open?'rubric-open':''}>
        <button className="rubric-title" type="button" aria-expanded={open} aria-controls={'rubric-'+row.id} onClick={()=>{setExpanded(open?null:row.id);setMessage('')}}>
          <span>{row.name}</span><ChevronDown size={18} aria-hidden="true"/>
        </button>
        <div id={'rubric-'+row.id} hidden={!open} className="rubric-card">{open && <RubricCard key={row.revision} row={row} onSaved={changed}/>}</div>
      </li>
    })}</ul>:<p className="catalog-empty">{query.trim()?'По этому названию рубрики не найдены.':filter==='active'?'Действующих рубрик пока нет.':filter==='archived'?'Архив рубрик пуст.':'Отключённых рубрик пока нет.'}</p>}
  </div>
}
