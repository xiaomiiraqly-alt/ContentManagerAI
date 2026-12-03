import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

export function CalendarMove({materials,materialId,openedRevision,canMove,organizationNames,onMove}){
  const [selected,setSelected]=useState(null),[date,setDate]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [linked,setLinked]=useState(null),[reading,setReading]=useState(Boolean(materialId))
  const [loadError,setLoadError]=useState(''),[attempt,setAttempt]=useState(0)
  const submitting=useRef(false)
  useEffect(()=>{
    if(!materialId)return
    if(!/^[a-z0-9_-]{1,128}$/i.test(materialId)){setReading(false);setLoadError('Адрес материала некорректен.');return}
    let active=true
    setReading(true);setLoadError('')
    api('/posts/'+encodeURIComponent(materialId)).then(row=>{
      if(!active)return
      if(row.id!==materialId)throw Error('Материал недоступен.')
      setLinked(row)
      setSelected({...row,revision:/^[1-9]\d*$/.test(openedRevision)?Number(openedRevision):row.revision})
      setDate(row.date||'')
    }).catch(e=>{if(active)setLoadError(e.message)}).finally(()=>{if(active)setReading(false)})
    return ()=>{active=false}
  },[materialId,openedRevision,attempt])
  const listed=materials.find(row=>row.id===materialId)
  let options=materials
  if(linked && (!listed||listed.revision<=linked.revision)){
    const remaining=materials.filter(row=>row.id!==materialId)
    options=canMove(linked)?[linked,...remaining]:remaining
  }
  const current=selected && options.find(row=>row.id===selected.id)
  const changed=current && selected.revision!==current.revision
  const canSave=current && !changed && !busy && selected.date!==date
  function choose(post){
    setSelected(post);setDate(post?.date??'');setError('')
  }
  async function submit(event){
    event.preventDefault()
    if(!canSave||submitting.current)return
    submitting.current=true;setBusy(true);setError('')
    try{if(await onMove(selected,date))location.hash='#calendar'}
    catch(e){
      setError(e.message)
      if(e.status===409 && materialId===selected.id){
        try{setLinked(await api('/posts/'+encodeURIComponent(materialId)))}catch(problem){setLinked(null);setLoadError(problem.message)}
      }
    }
    finally{submitting.current=false;setBusy(false)}
  }
  return <form className="plan-move-form" aria-label="Перенос публикации" onSubmit={submit}>
        {reading && <p role="status">Загружаем выбранный материал…</p>}
        {loadError && <p role="alert">{loadError} <button type="button" className="secondary" onClick={()=>setAttempt(value=>value+1)}>Повторить загрузку</button></p>}
        <label>Материал<select aria-label="Материал" className="filter" value={current?.id??''} disabled={busy||reading}
          onChange={event=>choose(options.find(row=>row.id===event.target.value))}>
          <option value="">Выберите материал</option>
          {options.map(row=><option key={row.id} value={row.id}>{row.title} · {organizationNames.get(row.organization)} · {row.date||'Банк идей'}</option>)}
        </select></label>
        <label>Новая дата<input className="filter" type="date" value={date} disabled={busy || !current} onChange={event=>setDate(event.target.value)}/></label>
        {selected?.date && <button className="secondary" type="button" disabled={busy||!date} onClick={()=>setDate('')}>Выбрать банк идей</button>}
        {!reading && !options.length && <p>В выбранном периоде и банке идей пока нет материалов для переноса.</p>}
        {current && !date && <p>Без даты материал попадёт в банк идей.</p>}
        {selected && !current && <p role="status">Материал больше недоступен для переноса.</p>}
        {error && <p role="alert">{error}</p>}
        {changed && <section aria-label="Изменения материала">
          <p>Текущая дата публикации — {current.date||'без даты'}{current.time && ' в '+current.time}.</p>
          <button type="button" className="secondary" disabled={busy}
            onClick={()=>{setSelected(current);setError('')}}>Использовать обновлённую версию</button>
        </section>}
        <div className="flex gap-2"><button type="submit" className="primary" disabled={!canSave}>Сохранить перенос</button>
          <a className="secondary" href="#calendar">Отмена</a></div>
      </form>
}
