import {JointPlan} from './JointPlan'
import {seriesBody} from './series-body'
import RecurrenceFields,{scheduleLabel} from './RecurrenceFields'
import {useEffect,useId,useRef,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'
import {planningDate,planningPeriod} from './planning-date'
import './planning-forms.css'


const key=row=>row.id+'/'+row.date

function SelectionSummary({rows,from,to}){
  if(!rows.length)return null
  const channelNames=[...new Set(rows.flatMap(row=>row.platforms))].map(id=>platforms[id] || id)
  return <p role="status">{planningPeriod(from,to)} · {channelNames.join(', ')} · Выбрано: {rows.length}</p>
}

function SeriesPeriod({org,admin,channels,templates,from,to,onApplied}) {
  const [rules,setRules]=useState([])
  const [draft,setDraft]=useState(null)
  const reservePath='/organizations/'+encodeURIComponent(org)+'/planning-reserves'
  const batchPath='/organizations/'+encodeURIComponent(org)+'/planning-batches'
  const [batches,setBatches]=useState([])
  const [confirmBatch,setConfirmBatch]=useState('')
  const [reserves,setReserves]=useState([])
  const [day,setDay]=useState(from)
  const [platform,setPlatform]=useState(channels[0]?.platform || '')
  const ideaPath='/organizations/'+encodeURIComponent(org)+'/idea-plan'
  const [options,setOptions]=useState({dailyLimit:1,platform:'',tag:'',mode:'ideas'})
  function changeOption(field,value) {
    setOptions(previous=>({...previous,[field]:value}))
    setIdeas(null)
    setChosen([])
  }
  const [ideas,setIdeas]=useState(null)
  const [chosen,setChosen]=useState([])
  const [pins,setPins]=useState([])
  const [preferred,setPreferred]=useState([])
  async function rankIdeas(){
    setBusy(true)
    try{const r=await api(ideaPath.replace('/idea-plan','/idea-ranking'),'POST',{...options,from,to});setPins([]);setIdeas(r.rows);setPreferred(r.preferred);setChosen([]);setExcluded([]);setMessage(r.model?'Рейтинг модели · '+r.model:'Нет идей для рейтинга.')}
    catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  const [excluded,setExcluded]=useState([])
  async function findIdeas(omit=[]) {
    setBusy(true)
    try {
      if(!omit.length){setIdeas(await api(ideaPath+'?'+new URLSearchParams({from,to,...options})));setPins([]);setPreferred([]);setExcluded([]);setChosen([])}
      else{
        const id=omit.at(-1),old=ideas.find(r=>r.id===id),keep=ideas.filter(r=>r.id!==id)
        const result=await api('/joint-plan/preview','POST',{from,to,organizations:[org],options:{[org]:{...options,pins:keep,preferred,excluded:omit}}})
        const replacement=result.find(r=>r.date===old.date && !keep.some(k=>k.id===r.id))
        if(!replacement){setMessage('Для этого слота другой подходящей темы нет.');return}
        setIdeas(ideas.map(r=>r.id===id?replacement:r));setChosen(chosen.map(i=>i===id?replacement.id:i));setPins(keep);setExcluded(omit)
      }
      setMessage('')
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  async function scheduleIdeas() {
    setBusy(true)
    try {
      const result=pins.length||excluded.length||preferred.length?await api('/joint-plan/apply','POST',{from,to,organizations:[org],options:{[org]:{...options,pins,preferred,excluded}},selected:ideas.filter(r=>chosen.includes(r.id)).map(r=>({...r,org}))}):await api(ideaPath,'POST',{from,to,...options,prefer:preferred.join(','),exclude:excluded.join(','),selected:ideas.filter(row=>chosen.includes(row.id))})
      setMessage('Запланировано идей: '+result.scheduled)
      setIdeas(null);setChosen([]);setRefresh(r=>r+1)
      await onApplied()
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  const [people,setPeople]=useState([])
  const [offers,setOffers]=useState([])
  const [selected,setSelected]=useState([])
  const [loaded,setLoaded]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    setLoaded(false)
    Promise.all([api('/weekly-series'),api('/weekly-series/preview?'+new URLSearchParams({org,from,to})),api(reservePath+'?'+new URLSearchParams({from,to})),api(batchPath+'?'+new URLSearchParams({from,to})),admin?api('/organizations/'+org+'/task-assignees'):[]]).then(([rows,proposals,slots,history,staff])=>{
      if(!active)return
      setPeople(staff);setBatches(history);setReserves(slots);setRules(rows.filter(row=>row.org_id===org));setOffers(proposals);setSelected([]);setLoaded(true)
    }).catch(e=>{if(active)setMessage(e.message)})
    return ()=>{active=false}
  },[org,from,to,refresh])
  async function changeReserve(id) {
    setBusy(true)
    try {
      if(id) await api(reservePath+'/'+id,'DELETE')
      else await api(reservePath,'POST',{day,platform})
      setMessage(id?'Резерв снят':'Дата оставлена для оперативной публикации')
      setRefresh(value=>value+1)
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  async function undo(id) {
    setBusy(true)
    try {
      const result=await api(batchPath+'/'+id+'/undo','POST',{})
      setConfirmBatch('')
      setMessage('Удалено черновиков: '+result.removed+'. Сохранено с изменениями: '+result.kept+'.'+(result.restored?' Восстановлено прежних дат или мест в банке: '+result.restored+'.':'' ))
      setRefresh(value=>value+1)
      await onApplied()
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  function field(name,value){setDraft({...draft,[name]:value})}
  async function save(event) {
    event.preventDefault()
    setBusy(true)
    try{
      await api('/organizations/'+org+'/weekly-series/'+draft.id,'PUT',{...draft,sequence_titles:(draft.partsText ?? (draft.sequence_titles || []).join('\n')).split('\n').map(s=>s.trim()).filter(Boolean)})
      await onApplied()
      setDraft(null);setRefresh(r=>r+1);setMessage('Правило сохранено')
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  async function apply() {
    setBusy(true)
    try{
      const result=await api('/organizations/'+org+'/weekly-series/apply','POST',offers.filter(row=>selected.includes(key(row))))
      setSelected([]);setRefresh(r=>r+1);setMessage('Добавлено черновиков: '+result.created)
      await onApplied()
    }catch(e){setMessage(e.message);if(e.status===409)setRefresh(r=>r+1)}finally{setBusy(false)}
  }
  return <div className="series-work">
    {rules.map(rule=><div key={rule.id}><strong>{rule.title}</strong> · {scheduleLabel(rule)} · {rule.platforms.map(p=>platforms[p]).join(', ')}{!rule.enabled && ' · приостановлена'}{rule.automation_owner && ' · автосоздание черновиков'}
      {admin && <button type="button" className="secondary" onClick={()=>setDraft({...rule,automatic:Boolean(rule.automation_owner)})}>Изменить правило</button>}</div>)}
    {admin && !draft && channels.length>0 && <button type="button" className="secondary" onClick={()=>setDraft({id:crypto.randomUUID(),title:'',tag:'',platform:channels[0].platform,platforms:[channels[0].platform],revision:0,enabled:true,weekday:5})}>Новая регулярная серия</button>}
    {draft && <form className="fields" onSubmit={save}>
      <label>Название серии<input value={draft.title} required maxLength={180} onChange={e=>field('title',e.target.value)}/></label>
      <label>Рубрика серии<input value={draft.tag} required maxLength={120} onChange={e=>field('tag',e.target.value)}/></label>
      <label>Подготовка выпуска<select value={draft.use_bank?'bank':draft.body_template==null?'empty':'template'} onChange={e=>setDraft({...draft,use_bank:e.target.value==='bank',body_template:e.target.value==='template'?'':null})}>
        <option value="empty">Пустая карточка</option><option value="bank">Тема из банка идей</option><option value="template">Черновик по шаблону</option>
      </select></label>
      {draft.body_template!=null && <label className="wide">Шаблон общего текста<textarea required maxLength={12000} value={draft.body_template} onChange={e=>field('body_template',e.target.value)}/>
        <small>{'Доступные подстановки: {название}, {рубрика}, {дата}, {время}.'}</small></label>}
      <RecurrenceFields draft={draft} setDraft={setDraft}/>
      <label>Готовая последовательность<select defaultValue="" onChange={e=>{if(e.target.value)field('partsText',e.target.value)}}>
        <option value="">Выбрать</option><option value={'Анонс\nМероприятие\nИтоги'}>Анонс, мероприятие, итоги</option>
        <option value={'Загадка\nОтвет'}>Загадка и ответ</option><option value={'Часть 1\nЧасть 2\nЧасть 3'}>Три выпуска</option></select></label>
      <label>Последовательность частей цикла<textarea placeholder={'Анонс\nМероприятие\nИтоги'} value={draft.partsText ?? (draft.sequence_titles || []).join('\n')} onChange={e=>field('partsText',e.target.value)}/></label>
      {draft.revision>0 && <label>Применить изменения расписания и содержания<select value={draft.scope||'rule'} onChange={e=>field('scope',e.target.value)}>
        <option value="rule">Только правило для новых выпусков</option><option value="future">Также будущие неизменённые черновики</option>
        <option value="all">Также все неизменённые черновики</option></select></label>}
      <label>Горизонт планирования, дней<input type="number" min="0" max="366" placeholder="Весь выбранный период" value={draft.horizon_days ?? ''} onChange={e=>field('horizon_days',e.target.value===''?null:Number(e.target.value))}/></label>
      <label>Ответственный за серию<select value={draft.assignee_id || ''} onChange={e=>field('assignee_id',e.target.value || null)}>
        <option value="">Не назначен</option>{people.map(person=><option key={person.id} value={person.id}>{person.login}</option>)}
      </select></label>
      <label>Начало действия серии<input type="date" value={draft.starts_on || ''} max={draft.ends_on || undefined} onChange={e=>field('starts_on',e.target.value || null)}/></label>
      <label>Окончание серии<input type="date" value={draft.ends_on || ''} min={draft.starts_on || undefined} onChange={e=>field('ends_on',e.target.value || null)}/></label>
      <label>Время выпуска (МСК)<input type="time" value={draft.post_time || ''} onChange={e=>field('post_time',e.target.value || null)}/></label>
      <fieldset><legend>Площадки серии</legend>{channels.map(c=><label key={c.id}>
        <input type="checkbox" checked={draft.platforms.includes(c.platform)} onChange={event=>{
          const selected=event.target.checked?[...draft.platforms,c.platform]:draft.platforms.filter(p=>p!==c.platform)
          setDraft({...draft,platform:selected[0] || '',platforms:selected,template_scopes:Object.fromEntries(Object.entries(draft.template_scopes || {}).filter(([p])=>selected.includes(p)))})
        }}/> {platforms[c.platform]}
      </label>)}</fieldset>
      {draft.platforms.map(channel=><label key={channel}>Шаблон серии · {platforms[channel]}
        <select value={JSON.stringify(draft.template_scopes?.[channel] ?? null)} onChange={e=>{
          const scopes={...draft.template_scopes},choice=JSON.parse(e.target.value)
          if(choice===null)delete scopes[channel]
          else scopes[channel]=choice
          field('template_scopes',scopes)
        }}>
          <option value="null">По рубрике материала</option>
          {templates.filter(t=>t.platform===channel).map(t=><option key={t.scope} value={JSON.stringify(t.scope)}>{t.scope || 'Общий шаблон площадки'}</option>)}
        </select>
      </label>)}
      <label><input type="checkbox" checked={Boolean(draft.automatic)} onChange={e=>field('automatic',e.target.checked)}/> Создавать черновики в фоне
        <small>Проверка каждые пять минут. Без горизонта планирования создаются только сегодняшние выпуски.</small></label>
      <label><input type="checkbox" checked={draft.enabled} onChange={e=>field('enabled',e.target.checked)}/> Серия активна</label>
      <button className="primary" disabled={busy || !draft.platforms.length || [draft.recurrence?.months,draft.recurrence?.days,draft.recurrence?.dates].some(values=>values?.length===0)}>Сохранить правило</button><button type="button" onClick={()=>setDraft(null)}>Отмена</button>
    </form>}
    <details><summary>Резерв для оперативных публикаций{reserves.length?' · '+reserves.length:''}</summary>
      <form className="fields" onSubmit={e=>{e.preventDefault();changeReserve()}}>
        <label>Дата резерва<input type="date" min={from} max={to} required value={day} onChange={e=>setDay(e.target.value)}/></label>
        <label>Площадка резерва<select value={platform} onChange={e=>setPlatform(e.target.value)}>
          {channels.map(c=><option key={c.id} value={c.platform}>{platforms[c.platform]}</option>)}
        </select></label>
        <button className="secondary" disabled={busy || !platform}>Зарезервировать дату</button>
      </form>
      {reserves.map(slot=><div key={slot.id}><time dateTime={slot.day}>{planningDate(slot.day)}</time> · {platforms[slot.platform]}{' '}
        <button type="button" className="secondary" disabled={busy} onClick={()=>changeReserve(slot.id)}>Снять резерв</button></div>)}
    </details>
    <h2 className="series-proposals">Предложения на {planningPeriod(from,to)}</h2>
    {loaded && offers.length===0 && <small>Новых выпусков на этот период нет.</small>}
    {loaded && offers.length>1 && <button className="secondary" type="button" disabled={busy}
      onClick={()=>setSelected(selected.length===offers.length?[]:offers.map(key))}>
      {selected.length===offers.length?'Снять выбор выпусков':'Выбрать все выпуски'}
    </button>}
    {loaded && offers.map(row=><label key={key(row)}><input type="checkbox" checked={selected.includes(key(row))} onChange={e=>setSelected(prev=>e.target.checked?[...prev,key(row)]:prev.filter(v=>v!==key(row)))}/>
      {' '}<time dateTime={row.date}>{planningDate(row.date)}</time> {row.post_time} · {row.title}{row.part && ' · '+row.part} · {row.platforms.map(p=>platforms[p]).join(', ')}
      {row.idea_title && <strong className="block">Из банка идей · {row.idea_title}</strong>}
      {row.body_template && <span className="block whitespace-pre-wrap">{seriesBody(row,row.date)}</span>}</label>)}
    {loaded && <SelectionSummary rows={offers.filter(row=>selected.includes(key(row)))} from={from} to={to}/>}
    {loaded && offers.length>0 && <button type="button" className="primary" disabled={busy || !selected.length || selected.length>500} onClick={apply}>Добавить выбранные черновики ({selected.length})</button>}
    <section aria-label="Подбор из банка идей">
      <fieldset disabled={busy} className="fields"><legend>Параметры подбора</legend>
        <label>Режим планирования<select value={options.mode} onChange={e=>changeOption('mode',e.target.value)}>
          <option value="ideas">Идеи без даты</option><option value="reschedule">Перепланировать черновики периода</option>
        </select></label>
        <label>Лимит публикаций в день на площадку<input type="number" min="1" max="50" value={options.dailyLimit}
          onChange={e=>changeOption('dailyLimit',e.target.value)}/></label>
        <label>Площадки идеи<select value={options.platform} onChange={e=>changeOption('platform',e.target.value)}>
          <option value="">Любой набор площадок</option>
          {channels.map(c=><option key={c.id} value={c.platform}>Только {platforms[c.platform]}</option>)}
        </select></label>
        <label>Рубрика для подбора<input placeholder="Все рубрики" value={options.tag} maxLength={120} onChange={e=>changeOption('tag',e.target.value)}/></label>
      </fieldset>
      <button type="button" className="secondary" disabled={busy} onClick={rankIdeas}>Подобрать с локальной моделью</button>
      <button type="button" className="secondary" disabled={busy || !Number.isInteger(Number(options.dailyLimit)) || options.dailyLimit<1 || options.dailyLimit>50} onClick={()=>findIdeas()}>{options.mode==='reschedule'?'Предложить новые даты':'Подобрать идеи по матрице'}</button>
      {ideas?.length===0 && <p>На свободные даты нет подходящих черновиков с проверенными фактами и рубрикой из матрицы.</p>}
      {ideas?.length>1 && <button className="secondary" type="button" disabled={busy}
      onClick={()=>setChosen(chosen.length===ideas.length?[]:ideas.map(row=>row.id))}>
      {chosen.length===ideas.length?'Снять выбор материалов':'Выбрать все материалы'}
    </button>}
    {ideas?.map(row=><label key={row.id} className="block">
        <input type="checkbox" checked={chosen.includes(row.id)} onChange={e=>setChosen(prev=>e.target.checked?[...prev,row.id]:prev.filter(id=>id!==row.id))}/>
        {' '+(row.previousDay?planningDate(row.previousDay)+' → ':'')+planningDate(row.date)+(row.time?' '+row.time+' МСК':'')+' · '+row.title+' · '+row.tag+' · '+row.platforms.map(p=>platforms[p]).join(', ')}
        {[['eventDate','Событие'],['preparationDue','Срок подготовки'],['approvalDue','Срок согласования'],['taskDue','Срок задачи по замечанию']].map(([field,label])=>
          row[field] && <small className="block" key={field}>{label} · <time dateTime={row[field]}>{planningDate(row[field])}</time></small>)}
        <button type="button" className="secondary" disabled={busy || excluded.length>=499} onClick={e=>{e.preventDefault();findIdeas([...excluded,row.id])}}>Предложить вместо этой темы другую</button>
        {row.reasons.map(r=><small className="block" key={r.platform}>{platforms[r.platform]} · {r.group}: в плане {r.count} из {r.total}, цель {r.target}%</small>)}
      </label>)}
      {ideas && <SelectionSummary rows={ideas.filter(row=>chosen.includes(row.id))} from={from} to={to}/>}
      {ideas?.length>0 && <button type="button" className="primary" disabled={!chosen.length || busy || chosen.length>500} onClick={scheduleIdeas}>Запланировать выбранные идеи ({chosen.length})</button>}
    </section>
    {batches.length>0 && <details><summary>История заполнения за период</summary>
      <ul>{batches.map(batch=><li key={batch.id} className="my-2">
        <strong>{planningPeriod(batch.first_day,batch.last_day)}</strong>
        {' · '+batch.login+' · черновиков: '+batch.created_count}
        {batch.undone_at?<small> · Отменено. Удалено: {batch.removed_count}, сохранено: {batch.kept_count}{batch.restored_count>0 && ' · Восстановлено прежних дат или мест в банке: '+batch.restored_count}</small>
          : batch.can_undo && (confirmBatch===batch.id?<div>
            <p>Отменить заполнение? Новые неизменённые черновики будут удалены, а перенесённые материалы вернутся на прежние даты или в банк идей. Материалы с ручными правками останутся в календаре.</p>
            <button type="button" className="secondary" disabled={busy} onClick={()=>undo(batch.id)}>Подтвердить отмену</button>
            <button type="button" disabled={busy} onClick={()=>setConfirmBatch('')}>Оставить черновики</button>
          </div>:<button type="button" className="secondary" disabled={busy} onClick={()=>setConfirmBatch(batch.id)}>Отменить заполнение</button>)}
      </li>)}</ul>
    </details>}
    {(chosen.length>500 || selected.length>500) && <small role="alert">За один раз можно применить до 500 предложений. Уменьшите период или снимите часть отметок.</small>}
    {message && <small role="status">{message}</small>}
  </div>
}

export default function WeeklySeries({workspace,organization,from,to,onApplied}) {
  const [open,setOpen]=useState(false)
  const [selected,setSelected]=useState(workspace.organizations[0]?.id)
  const org=organization==='all'?selected:organization
  const [custom,setCustom]=useState(null)
  const [rangeError,setRangeError]=useState('')
  const [editingRange,setEditingRange]=useState(false)
  const rangeId=useId(),rangeButton=useRef(null)
  const start=custom?.from || from,end=custom?.to || to
  function applyRange(event) {
    event.preventDefault()
    const values=Object.fromEntries(new FormData(event.currentTarget))
    if(values.from>values.to || Date.parse(values.to)-Date.parse(values.from)>366*86400000) {
      setRangeError('Выберите период до года с окончанием после начала или в тот же день.')
      return
    }
    setCustom(values);setEditingRange(false);setRangeError('');rangeButton.current?.focus()
  }
  return <details className="analysis-panel mb-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Регулярные серии</summary>
    {open && <>
      <div className="series-settings">
      <label className="planning-scope">Организация серии<select disabled={organization!=='all'} value={org} onChange={e=>setSelected(e.target.value)}>
        {workspace.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="secondary series-period-toggle" ref={rangeButton} aria-controls={rangeId} aria-expanded={editingRange}
          onClick={()=>{setRangeError('');setEditingRange(!editingRange)}}>{editingRange?'Закрыть выбор периода':'Выбрать период планирования'}</button>
        {custom && <button type="button" className="secondary" onClick={()=>{setCustom(null);setEditingRange(false);setRangeError('');rangeButton.current?.focus()}}>Использовать период календаря</button>}
      </div>
      <div id={rangeId} hidden={!editingRange}>{editingRange && <form className="fields" onSubmit={applyRange}>
        <label>Начало периода планирования<input type="date" name="from" required defaultValue={start}/></label>
        <label>Конец периода планирования<input type="date" name="to" required defaultValue={end}/></label>
        <button className="secondary">Показать период</button>
        {rangeError && <small role="alert">{rangeError}</small>}
      </form>}</div>
      {workspace.organizations.length>1 && <JointPlan key={start+end} organizations={workspace.organizations.filter(o=>['admin','editor','approver'].includes(o.role))} from={start} to={end} onApplied={onApplied}/>}
      </div>
      <SeriesPeriod key={[org,start,end].join('/')} org={org} admin={workspace.organizations.find(o=>o.id===org)?.role==='admin'}
        templates={workspace.templates.filter(t=>t.org_id===org)} channels={workspace.channels.filter(c=>c.org_id===org)} from={start} to={end} onApplied={onApplied}/>
    </>}
  </details>
}
