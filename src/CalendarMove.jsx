import {useRef,useState} from 'react'

export function CalendarMove({materials,organizationNames,onMove}){
  const dialog=useRef(null)
  const [selected,setSelected]=useState(null),[date,setDate]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const current=selected && materials.find(row=>row.id===selected.id)
  const changed=current && selected.revision!==current.revision
  const canSave=current && !changed && !busy && selected.date!==date
  function choose(post){
    setSelected(post);setDate(post?.date??'');setError('')
  }
  async function submit(event){
    event.preventDefault()
    if(!canSave)return
    setBusy(true);setError('')
    try{if(await onMove(selected,date))dialog.current.close()}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <><button type="button" className="secondary" disabled={!materials.length}
    onClick={()=>{choose(materials[0]);dialog.current.showModal()}}>Перенести публикацию</button>
    <dialog ref={dialog} className="calendar-move" aria-label="Перенос публикации">
      <form className="grid gap-3" onSubmit={submit}><h2>Перенос публикации</h2>
        <label>Материал<select aria-label="Материал" className="filter" value={selected?.id??''} disabled={busy}
          onChange={event=>choose(materials.find(row=>row.id===event.target.value))}>
          {materials.map(row=><option key={row.id} value={row.id}>{row.title} · {organizationNames.get(row.organization)} · {row.date||'Банк идей'}</option>)}
        </select></label>
        <label>Новая дата<input className="filter" type="date" value={date} disabled={busy} onChange={event=>setDate(event.target.value)}/></label>
        {selected?.date && <button className="secondary" type="button" disabled={busy||!date} onClick={()=>setDate('')}>Выбрать банк идей</button>}
        {!date && <p>Материал будет в банке идей без времени публикации.</p>}
        {selected && !current && <p role="status">Материал больше недоступен для переноса.</p>}
        {error && <p role="alert">{error}</p>}
        {changed && <section aria-label="Изменения материала">
          <p>Текущая дата публикации — {current.date||'без даты'}{current.time && ' в '+current.time}.</p>
          <button type="button" className="secondary" disabled={busy}
            onClick={()=>{setSelected(current);setError('')}}>Использовать обновлённую версию</button>
        </section>}
        <div className="flex gap-2"><button type="button" className="secondary" disabled={busy} onClick={()=>dialog.current.close()}>Отмена</button>
          <button type="submit" className="primary" disabled={!canSave}>Сохранить перенос</button></div>
      </form>
    </dialog></>
}
