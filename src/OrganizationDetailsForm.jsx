import {useEffect,useId,useRef,useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'

const labels={name:'Название организации',display_name:'Название канала',url:'Ссылка на канал',external_id:'Внешний идентификатор'}
function validate(fields){
  const errors={}
  if('name' in fields && !fields.name.trim())errors.name='Введите название организации.'
  for(const [key,value] of Object.entries(fields)){
    const max=key==='url'?2048:key==='name'?240:180
    if(value.trim().length>max)errors[key]='Используйте до '+max+' символов.'
  }
  if(fields.url){
    try{if(new URL(fields.url).protocol!=='https:')errors.url='Введите полный адрес канала с https://.'}
    catch{errors.url='Введите полный адрес канала с https://.'}
  }
  return errors
}
export function SettingsForm({organization,channel,onSaved}){
  const group=channel?'channels':'organizations',entity=channel||organization
  const [base,setBase]=useState(entity),[errors,setErrors]=useState({}),[notice,setNotice]=useState(''),[issue,setIssue]=useState(null)
  const [busy,setBusy]=useState(false),[denied,setDenied]=useState(false),[comparison,setComparison]=useState(null)
  const form=useRef(null),focus=useRef(null),prefix=useId()
  const names=channel?['display_name','url',...(organization.isOwner?['external_id']:[])]:['name']
  useEffect(()=>{
    if(!busy && focus.current){form.current?.elements.namedItem(focus.current)?.focus();focus.current=null}
  },[errors,busy])
  function invalid(fields){
    focus.current=names.find(key=>fields[key])
    setErrors(fields)
  }
  async function submit(event){
    event.preventDefault()
    if(busy || issue?.conflict || denied)return
    const values=Object.fromEntries(new FormData(form.current))
    setNotice('');setIssue(null)
    const local=validate(values)
    if(Object.keys(local).length){invalid(local);return}
    setErrors({});setBusy(true)
    try{
      const row=await api('/'+group+'/'+entity.id,'PATCH',{...values,revision:base.revision})
      setBase(row);onSaved(group,row);setComparison(null);setNotice('Сохранено')
    }catch(e){
      const fieldMessages={}
      for(const name of names)if(e.fieldErrors?.[name]?.length)fieldMessages[name]=e.fieldErrors[name].join(' ')
      if(channel && values.external_id && e.status===409 && e.message.includes('Этот канал площадки уже указан'))fieldMessages.external_id=e.message
      if(Object.keys(fieldMessages).length)invalid(fieldMessages)
      else setIssue({text:e instanceof TypeError?'Не удалось сохранить. Проверьте соединение и повторите сохранение.':e.message,conflict:e.status===409||e.status===412})
    }finally{setBusy(false)}
  }
  async function compare(){
    setBusy(true)
    try{
      const workspace=await api('/workspace')
      const access=workspace.organizations.find(row=>row.id===organization.id)
      const current=workspace[group].find(row=>row.id===entity.id)
      if(access?.role!=='admin' || !current || (channel && organization.isOwner && !access.isOwner)){
        setDenied(true);setIssue({text:'Права доступа изменились. Введённые значения доступны для копирования.'});return
      }
      for(const key of names){
        const input=form.current.elements.namedItem(key)
        if(input.value===String(base[key]??''))input.value=String(current[key]??'')
      }
      setComparison(current);setBase(current);setIssue(null)
      setNotice('Получена текущая версия. Сверьте значения перед сохранением.')
    }catch(e){
      setIssue({text:'Не удалось загрузить текущую версию. '+e.message,conflict:true})
    }finally{setBusy(false)}
  }
  function field(name){
    const hint=prefix+'-'+name
    return <div key={name} className="setting-field"><label>{labels[name]}
      <input name={name} type={name==='url'?'url':'text'} required={name==='name'} maxLength={name==='url'?2048:name==='name'?240:180}
        placeholder={name==='url'?'https://':undefined} defaultValue={entity[name]||''} readOnly={denied}
        aria-invalid={errors[name]?'true':undefined} aria-describedby={errors[name]?hint:undefined}
        onChange={()=>{setNotice('');if(errors[name])setErrors(old=>({...old,[name]:undefined}))}}/></label>
      {errors[name] && <p id={hint} className="setting-field-error">{errors[name]}</p>}
    </div>
  }
  return <form className="fields" ref={form} onSubmit={submit} noValidate>
    <fieldset className="wide grid gap-2" disabled={organization.role!=='admin' || busy}>
      {channel && <legend>{channelLabel(channel)}</legend>}
      {names.map(field)}
      {channel && organization.id==='ministry' && ['max','telegram','vk'].includes(channel.platform) &&
        <a target="_blank" rel="noreferrer" href="https://minecology.khogov.ru/kontakty/">Сверить адрес с официальным каталогом министерства</a>}
      {comparison && <section className="setting-comparison"><h3>Сохранённые значения</h3><dl>
        {names.map(key=><div key={key}><dt>{labels[key]}</dt><dd>{comparison[key]||'Не указано'}</dd></div>)}</dl></section>}
      {organization.role==='admin' && <button type="submit" className="primary" disabled={denied||issue?.conflict} aria-busy={busy||undefined}>{channel?'Сохранить канал':'Сохранить название'}</button>}
    </fieldset>
    {issue && <div className="wide"><p role="alert">{issue.text}</p>
      {issue.conflict && <button type="button" className="secondary" disabled={busy} onClick={compare}>Сверить с текущей версией</button>}
    </div>}
    {notice && <p role="status" className="wide">{notice}</p>}
  </form>
}
