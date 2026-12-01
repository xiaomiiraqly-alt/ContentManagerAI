import {useEffect,useState} from 'react'
import {api} from './Access'

const fields=[
  ['author','Автор',500],['source','Источник (ссылка или название архива)',2048],
  ['sourceDate','Дата источника'],['terms','Условия использования',4000],
]

function values(record){
  return {author:record.author??'',source:record.source??'',sourceDate:record.sourceDate??'',
    terms:record.terms??'',verified:Boolean(record.verified)}
}

function PhotoMetadata({id,onApply}){
  const [result,setResult]=useState(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const found=fields.filter(([name])=>typeof result?.[name]==='string' && result[name].trim())
  async function read(){
    setLoading(true);setError('');setResult(null)
    try{setResult(await api('/assets/'+encodeURIComponent(id)+'/photo-credits','POST',{}))}
    catch(failure){setError(failure.message)}
    finally{setLoading(false)}
  }
  return <section aria-label="Метаданные фотографии">
    <button className="secondary" type="button" disabled={loading} onClick={read}>
      {loading?'Чтение метаданных…':'Прочитать метаданные файла'}</button>
    {error && <p role="alert">{error}</p>}
    {result && <>{result.fromCache && <small>Данные предыдущего чтения этого файла.</small>}
      {found.length>0 ? <><dl>{found.map(([name,label])=><div key={name}><dt>{label}</dt><dd>{result[name]}</dd></div>)}</dl>
        <button className="secondary" type="button"
          onClick={()=>onApply(Object.fromEntries(found.map(([name])=>[name,result[name].trim()])))}>
          Перенести метаданные в форму</button></> :
        <p>В метаданных файла сведения об авторе, источнике и условиях использования не найдены.</p>}</>}
  </section>
}

export function AssetRights({id,references=[]}){
  const [open,setOpen]=useState(false)
  const [record,setRecord]=useState(null)
  const [draft,setDraft]=useState(null)
  const [conflict,setConflict]=useState(false)
  const [selected,setSelected]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [retry,setRetry]=useState(0)
  const path='/assets/'+encodeURIComponent(id)+'/rights'
  useEffect(()=>{
    if(!open||record)return
    let active=true
    setMessage('')
    api(path).then(latest=>{
      if(active){setRecord(latest);setDraft(values(latest))}
    }).catch(error=>{if(active)setMessage(error.message)})
    return ()=>{active=false}
  },[path,open,record,retry])
  const reference=references.find(item=>item.id===selected)
  function applyReference(){
    if(!reference)return
    setDraft({...draft,author:reference.author||'',source:reference.url||'',
      sourceDate:reference.sourceDate||'',terms:reference.terms||'',verified:false})
    setMessage('')
  }
  async function save(){
    setBusy(true);setMessage('')
    try{
      const latest=await api(path,'PUT',{...draft,revision:record.revision})
      setRecord({...record,...latest});setDraft(values({...draft,...latest}));setMessage('Сведения сохранены.')
    }catch(error){
      if(error.status===409){
        setConflict(true)
        try{
          const latest=await api(path)
          setRecord(latest)
          setMessage('Сведения изменены другим редактором. Сравните их с введёнными данными.')
        }catch(failure){
          setConflict(false)
          setMessage('Введённые данные сохранены в форме. '+failure.message)
        }
      }else setMessage(error.message)
    }finally{setBusy(false)}
  }
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Автор и права на оригинал</summary>
    {open && !draft && (message?<><p role="alert">{message}</p><button type="button" onClick={()=>setRetry(retry+1)}>Повторить загрузку</button></>:<small>Загрузка сведений…</small>)}
    {draft && <div className="grid gap-2">
      {conflict && <div className="rounded border p-2"><strong>Последняя сохранённая версия</strong>
        <dl>{fields.map(([name,label])=><div key={name}><dt>{label}</dt><dd>{record[name]||'—'}</dd></div>)}
          <dt>Права проверены</dt><dd>{record.verified?'Да':'Нет'}</dd></dl>
        <button type="button" disabled={busy} onClick={()=>{setConflict(false);setDraft({...draft,verified:false});setMessage('Проверьте и сохраните свою версию.')}}>Продолжить с моими данными</button>
        <button type="button" disabled={busy} onClick={()=>{setDraft(values(record));setConflict(false);setMessage('Показана последняя сохранённая версия.')}}>Принять сохранённую версию</button>
      </div>}
      <fieldset disabled={busy||!record.editable} className="grid gap-2">
        {open && record.editable && <PhotoMetadata id={id} onApply={data=>{
          setDraft(previous=>({...previous,...data,verified:false}));setMessage('')
        }}/>}
        {record.editable && references.length>0 && <><label>Сведения из сохранённой фотографии<select value={selected} onChange={event=>setSelected(event.target.value)}>
          <option value="">Выберите фотографию</option>{references.map(item=><option key={item.id} value={item.id}>{item.title||item.url}</option>)}</select></label>
          <button type="button" className="secondary" disabled={!reference} onClick={applyReference}>Перенести сведения в форму</button></>}
        {fields.map(([name,label,max])=><label key={name}>{label}{name==='terms'?
          <textarea rows={2} maxLength={max} value={draft[name]} onChange={event=>setDraft({...draft,[name]:event.target.value,verified:false})}/>:
          <input type={name==='sourceDate'?'date':'text'} maxLength={max} value={draft[name]} onChange={event=>setDraft({...draft,[name]:event.target.value,verified:false})}/>}</label>)}
        <label className="channel-choice"><input type="checkbox" checked={draft.verified}
          disabled={!draft.author.trim()||!draft.source.trim()||!draft.terms.trim()} onChange={event=>setDraft({...draft,verified:event.target.checked})}/>
          Я проверил авторство и условия использования этого файла</label>
        {record.editable && <button className="secondary" type="button" disabled={conflict||JSON.stringify(values(record))===JSON.stringify(draft)} onClick={save}>
          {busy?'Сохранение…':'Сохранить сведения об оригинале'}</button>}
      </fieldset>
      {message && <small role="status">{message}</small>}
    </div>}
  </details>
}
