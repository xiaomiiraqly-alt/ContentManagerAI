import {channelLabel} from './calendar'
import {useRef,useState} from 'react'
import {platforms} from './calendar'
import {originalSizeHint,uploadOriginal} from './original-upload'

export default function QuickIntake({workspace,organization,preferredOrganization,onSave}){
  const available=workspace.channels.filter(channel=>organization==='all' || channel.org_id===organization)
  const key='contentmanager.intake.'+workspace.user.id+'.'+organization
  const firstChannel=available.find(channel=>channel.org_id===preferredOrganization)??available[0]
  const blank=()=>({id:crypto.randomUUID(),title:'',body:'',eventDate:'',place:'',participants:'',result:'',reference:'',comment:'',channel:firstChannel?.id ?? '',names:[],assetIds:[]})
  const [draft,setDraft]=useState(()=>{
    try{
      const cached=JSON.parse(sessionStorage.getItem(key))
      if(cached && available.some(channel=>channel.id===cached.channel) &&
          ['id','title','body','eventDate'].every(field=>typeof cached[field]==='string') &&
          [cached.names,cached.assetIds].every(list=>Array.isArray(list) && list.length<=10 && list.every(item=>typeof item==='string')))return cached
    }catch{}
    return blank()
  })
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const submitting=useRef(false)
  const [storageError,setStorageError]=useState(false)
  const uploaded=useRef(new Map())
  const fileInput=useRef(null)
  function remember(next,clear=false){
    setDraft(next)
    try{
      if(clear)sessionStorage.removeItem(key)
      else sessionStorage.setItem(key,JSON.stringify(next))
      setStorageError(false)
    }catch{setStorageError(true)}
  }
  async function submit(event){
    event.preventDefault()
    if(submitting.current)return
    setError('')
    const channel=available.find(item=>item.id===draft.channel)
    const title=draft.title.trim()
    if(!channel || !title){setMessage('');setError('Укажите тему и канал учреждения.');return}
    const files=Array.from(fileInput.current.files)
    if(files.length>10){setMessage('');setError('В одну тему можно добавить до 10 вложений.');return}
    if(!files.length && draft.names.length && !draft.assetIds.length){
      setMessage('');setError('Выберите исходные файлы повторно или уберите вложения.')
      return
    }
    submitting.current=true
    setBusy(true)
    setMessage('')
    try{
      const ids=new Set(draft.assetIds)
      if(!ids.size){
        for(const file of files){
          const previous=uploaded.current.get(file)
          if(previous?.org===channel.org_id){ids.add(previous.id);continue}
          setMessage('Загрузка «'+file.name+'»…')
          const asset=await uploadOriginal(file,channel.org_id,setMessage)
          uploaded.current.set(file,{org:channel.org_id,id:asset.id})
          ids.add(asset.id)
        }
      }
      const intakeAssetIds=Array.from(ids)
      remember({...draft,assetIds:intakeAssetIds})
      await onSave({id:draft.id,title,intakeAssetId:intakeAssetIds[0] ?? null,intakeAssetIds,body:draft.body.trim(),eventDate:draft.eventDate,
        intakeDetails:Object.fromEntries(['place','participants','result','reference','comment'].map(k=>[k,draft[k]?.trim() || ''])),
        organization:channel.org_id,platforms:[channel.platform],date:'',time:'',status:'draft',tag:'',intake:true},true)
      if(fileInput.current)fileInput.current.value=''
      uploaded.current.clear()
      remember(blank(),true)
      setMessage('Тема сохранена в банке идей.')
    }catch(error){setMessage('');setError(error.message)}
    finally{submitting.current=false;setBusy(false)}
  }
  const field=name=>({value:draft[name] ?? '',onChange:event=>remember({...draft,[name]:event.target.value})})
  return <details className="analysis-panel mb-3"><summary>Быстро добавить тему</summary>
    <form className="fields" onSubmit={submit}><fieldset disabled={busy} aria-busy={busy||undefined} className="wide grid gap-2">
      <label>Вложение<input type="file" ref={fileInput} name="attachment" multiple onChange={event=>{
        uploaded.current.clear()
        remember({...draft,names:Array.from(event.target.files,file=>file.name),assetIds:[]})
      }}/><small>До 10 вложений. {originalSizeHint}</small></label>
      {draft.names.length>0 && !fileInput.current?.files.length && <div>
        <p>{draft.assetIds.length?'Загруженные вложения':'Выберите эти файлы повторно'} · {draft.names.join(', ')}</p>
        <button type="button" className="secondary" onClick={()=>remember({...draft,names:[],assetIds:[]})}>Убрать вложения</button>
      </div>}
      <label>Тема сообщения (обязательно)<input name="title" required maxLength={180} {...field('title')}/></label>
      <label>Учреждение и площадка (обязательно)<select name="channel" required value={draft.channel} onChange={event=>{
        const next=event.target.value
        const sameOrg=available.find(item=>item.id===next)?.org_id===available.find(item=>item.id===draft.channel)?.org_id
        remember({...draft,channel:next,assetIds:sameOrg?draft.assetIds:[]})
      }}>{available.map(channel=><option key={channel.id} value={channel.id}>
        {workspace.organizations.find(org=>org.id===channel.org_id)?.name} · {channelLabel(channel)}</option>)}</select></label>
      <label>Что известно<textarea name="body" rows={3} placeholder="Что произошло, где и кто участвовал" {...field('body')}/></label>
      <label>Дата события<input type="date" name="eventDate" {...field('eventDate')}/></label>
      <details><summary>Подробности события и источник</summary>
        {[['place','Место'],['participants','Участники'],['result','Результат'],['comment','Комментарий']].map(([key,label])=><label key={key}>{label}<input maxLength={500} {...field(key)}/></label>)}
        <label>Ссылка на источник<input type="url" maxLength={2048} {...field('reference')}/></label>
      </details>
      <button className="primary" disabled={!available.length}>{busy?'Сохраняем тему…':'В банк идей'}</button>
    </fieldset></form>
    {storageError && <p role="alert">Браузер не смог сохранить копию формы. Оставьте вкладку открытой до отправки.</p>}
    {error && <p role="alert">{error}</p>}
    <p role="status">{message}</p>
  </details>
}
