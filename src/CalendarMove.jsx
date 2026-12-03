import {useState} from 'react'

export function CalendarMove({materials,organizationNames,onMove}){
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
    try{if(await onMove(selected,date))location.hash='#calendar'}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <form className="plan-move-form" aria-label="Перенос публикации" onSubmit={submit}>
        <label>Материал<select aria-label="Материал" className="filter" value={selected?.id??''} disabled={busy}
          onChange={event=>choose(materials.find(row=>row.id===event.target.value))}>
          <option value="">Выберите материал</option>
          {materials.map(row=><option key={row.id} value={row.id}>{row.title} · {organizationNames.get(row.organization)} · {row.date||'Банк идей'}</option>)}
        </select></label>
        <label>Новая дата<input className="filter" type="date" value={date} disabled={busy || !current} onChange={event=>setDate(event.target.value)}/></label>
        {selected?.date && <button className="secondary" type="button" disabled={busy||!date} onClick={()=>setDate('')}>Выбрать банк идей</button>}
        {!materials.length && <p>В выбранном периоде и банке идей пока нет материалов для переноса.</p>}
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
