import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

export const modeNames={exact:'Точная републикация',adapt:'Адаптация текста',independent:'Самостоятельный ведомственный материал'}
const timeFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const outcomes={offered:'Предложено',skipped:'Пропущено',error:'Ошибка',failed:'Ошибка'}

export function ChoiceList({label,choices,selected,change,names={}}){
  return <fieldset className="grid gap-1"><legend>{label}</legend>
    {choices.map(value=><label key={value}><input type="checkbox" checked={selected.includes(value)}
      onChange={event=>change(event.target.checked?[...selected,value]:selected.filter(item=>item!==value))}/> {names[value] || value}</label>)}
  </fieldset>
}

function emptyRule(){
  return {enabled:false,mode:'adapt',allowedRubrics:[],platforms:[],intervalMinutes:0,instructions:'',revision:0}
}

function RecipientRule({target,rule,rubrics,editable,busy,save,run}){
  const [draft,setDraft]=useState(null),[newTag,setNewTag]=useState('')
  const saved=rule || emptyRule()
  const current=draft || saved
  const options=Array.from(new Set([...rubrics,...saved.allowedRubrics,...current.allowedRubrics])).sort((a,b)=>a.localeCompare(b,'ru'))
  const update=patch=>setDraft({...current,...patch})
  const validPlatforms=current.platforms.filter(key=>target.platforms.includes(key))
  const versionConflict=draft && current.revision!==saved.revision
  const ready=current.allowedRubrics.length>0 && validPlatforms.length>0 && !versionConflict && current.intervalMinutes!=='' &&
    Number.isInteger(Number(current.intervalMinutes)) && Number(current.intervalMinutes)>=0 && Number(current.intervalMinutes)<=43200
  function addTag(){
    const tag=newTag.trim()
    if(tag && !current.allowedRubrics.includes(tag))update({allowedRubrics:[...current.allowedRubrics,tag]})
    setNewTag('')
  }
  async function submit(event){
    event.preventDefault()
    if(!ready || !editable || newTag.trim())return
    const payload={enabled:current.enabled,mode:current.mode,platforms:validPlatforms,allowedRubrics:current.allowedRubrics,
      revision:current.revision,instructions:current.instructions,intervalMinutes:Number(current.intervalMinutes)}
    if(await save(target.id,payload)){setDraft(null);setNewTag('')}
  }
  return <details className="rounded border p-3"><summary>{target.name} · {saved.enabled?'Правило включено':'Правило выключено'}</summary>
    {versionConflict && <p role="alert">Сохранённая версия изменилась во время редактирования.</p>}
    <form onSubmit={submit}><fieldset className="fields" disabled={busy || !editable}>
      <label className="wide"><input type="checkbox" checked={current.enabled} onChange={e=>update({enabled:e.target.checked})}/> Предлагать новые согласованные материалы</label>
      <ChoiceList label="Рубрики правила" choices={options} selected={current.allowedRubrics} change={allowedRubrics=>update({allowedRubrics})}/>
      <div><label>Добавить рубрику<input value={newTag} maxLength={120} onChange={e=>setNewTag(e.target.value)}/></label>
        <button type="button" className="secondary" disabled={!newTag.trim() || current.allowedRubrics.length>=50} onClick={addTag}>Добавить в правило</button></div>
      <ChoiceList label="Площадки получателя" choices={target.platforms} selected={validPlatforms} change={selected=>update({platforms:selected})} names={platforms}/>
      <label>Режим обработки<select value={current.mode} onChange={e=>update({mode:e.target.value})}>
        {Object.entries(modeNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Интервал после публикации, минут<input required type="number" step="1" min="0" max="43200" value={current.intervalMinutes}
        onChange={e=>update({intervalMinutes:e.target.value})}/></label>
      <label className="wide">Инструкция получателю<textarea value={current.instructions} maxLength={4000} rows={3}
        onChange={e=>update({instructions:e.target.value})}/></label>
      {editable && <><button className="primary" disabled={!draft || !ready || Boolean(newTag.trim()) || current.allowedRubrics.length>50}>Сохранить правило</button>
        {draft && <button className="secondary" type="button" onClick={()=>{setDraft(null);setNewTag('')}}>Вернуть сохранённые настройки</button>}</>}
    </fieldset></form>
    {editable && saved.enabled && <button className="secondary" disabled={busy || Boolean(draft)} onClick={()=>run(target.id)}>Проверить новые согласования сейчас</button>}
  </details>
}

function RulePanel({organization,data,onUpdated}){
  const base='/organizations/'+encodeURIComponent(organization.id)+'/transfer-rules'
  const [state,setState]=useState(null),[notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const lock=useRef(false),request=useRef(0)
  async function refresh(){
    const number=++request.current
    const latest=await api(base)
    if(request.current===number)setState(latest)
  }
  useEffect(()=>{
    let active=true
    const n=++request.current
    api(base).then(value=>{if(active && n===request.current)setState(value)}).catch(e=>{if(active && n===request.current)setError(e.message)})
    return ()=>{active=false}
  },[base])
  async function perform(task){
    if(lock.current)return false
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await task();return true}catch(e){setError(e.message);return false}
    finally{lock.current=false;setBusy(false)}
  }
  function save(target,payload){
    return perform(async()=>{
      await api(base+'/'+encodeURIComponent(target),'PUT',payload)
      await refresh()
      setNotice('Настройки передачи сохранены')
    })
  }
  function run(target){
    return perform(async()=>{
      const result=await api(base+'/'+encodeURIComponent(target)+'/run','POST',{})
      setNotice('Создано предложений: '+result.offered+'. Пропущено: '+result.skipped+'.')
      await Promise.all([refresh(),onUpdated()])
    })
  }
  const rubrics=[...new Set(data.approved.map(item=>item.tag).filter(Boolean))]
  const targets=data.organizations.filter(org=>org.id!==organization.id)
  return <div className="grid gap-2">
    <p>После включения правила новые согласования проверяются по выбранным рубрикам. Получатель отдельно принимает предложение и согласует свою публикацию.</p>
    <button className="secondary" disabled={busy} onClick={()=>perform(refresh)}>Обновить правила и журнал</button>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!state && !error && <p role="status">Загружаем настройки…</p>}
    {state && <>
      {targets.map(target=><RecipientRule key={target.id} target={target} rubrics={rubrics}
        rule={state.rules.find(row=>row.targetOrg===target.id)} editable={state.editable} busy={busy} save={save} run={run}/>)}
      <section aria-label="Журнал автоматических предложений"><h4>Журнал проверок</h4>
        {state.attempts.length?<ul>{state.attempts.map((row,index)=><li key={row.id || index}>
          <strong>{row.title} · {outcomes[row.outcome] || row.outcome}</strong>
          <p>{timeFormat.format(new Date(row.createdAt))} МСК{row.detail?' · '+row.detail:''}</p>
        </li>)}</ul>:<p>Проверенных согласований пока нет.</p>}
      </section>
    </>}
  </div>
}

export function TransferRule(props){
  const [visited,setVisited]=useState(false)
  return <details onToggle={event=>{if(event.target===event.currentTarget && event.currentTarget.open)setVisited(true)}}>
    <summary>Правила автоматических предложений</summary>{visited && <RulePanel key={props.organization.id} {...props}/>}
  </details>
}
