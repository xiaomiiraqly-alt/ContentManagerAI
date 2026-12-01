import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {organizations,platforms} from './calendar'

import {ChoiceList,modeNames,TransferRule} from './TransferRule'
const statusNames={offered:'Ожидает решения',accepted:'Принято',rejected:'Отклонено',declined:'Отклонено'}
const timeFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const versionKey=row=>row.id+'/'+row.revision

function OfferForm({organization,data,busy,submit}){
  const [selectedVersion,setVersion]=useState(''),[targetId,setTargetId]=useState(''),[mode,setMode]=useState('adapt')
  const [channels,setChannels]=useState([]),[allowed,setAllowed]=useState([]),[interval,setInterval]=useState('0'),[instructions,setInstructions]=useState('')
  const retry=useRef(null)
  const versions=data.approved.filter(item=>item.tag?.trim())
  const rubrics=[...new Set(versions.map(row=>row.tag))].sort((a,b)=>a.localeCompare(b,'ru'))
  const targets=data.organizations.filter(org=>org.id!==organization.id)
  const target=targets.find(org=>org.id===targetId) || (!targetId && targets.length===1?targets[0]:null)
  const version=versions.find(row=>versionKey(row)===selectedVersion)
  const options=target?.platforms || []
  const validChannels=channels.filter(channel=>options.includes(channel))
  const validRubrics=allowed.filter(tag=>rubrics.includes(tag))
  function chooseVersion(key){
    const row=versions.find(item=>versionKey(item)===key)
    setVersion(key)
    if(row && !allowed.includes(row.tag))setAllowed([...allowed,row.tag])
  }
  async function send(event){
    event.preventDefault()
    if(!version || !target || !validChannels.length || !validRubrics.includes(version.tag))return
    const payload={materialId:version.id,sourceRevision:version.revision,targetOrg:target.id,mode,intervalMinutes:Number(interval),
      platforms:validChannels,allowedRubrics:validRubrics,instructions:instructions.trim()}
    const signature=JSON.stringify(payload)
    if(retry.current?.signature!==signature)retry.current={id:crypto.randomUUID(),signature}
    const ok=await submit({...payload,id:retry.current.id})
    if(ok){retry.current=null;setVersion('');setInstructions('')}
  }
  return <form onSubmit={send}><fieldset disabled={busy} className="fields"><legend>Предложить материал другому учреждению</legend>
    <label className="wide">Согласованная версия<select required value={selectedVersion} onChange={e=>chooseVersion(e.target.value)}>
      <option value="">Выберите материал</option>
      {versions.map(row=><option key={versionKey(row)} value={versionKey(row)}>{row.title} · версия {row.revision} · {row.tag}</option>)}
    </select></label>
    {!versions.length && <p>Пока нет согласованных версий с указанной рубрикой.</p>}
    <label>Учреждение-получатель<select required value={target?.id || ''} onChange={e=>{setTargetId(e.target.value);setChannels([])}}>
      <option value="">Выберите получателя</option>{targets.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}
    </select></label>
    <label>Режим передачи<select value={mode} onChange={e=>setMode(e.target.value)}>
      {Object.entries(modeNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {target && (options.length?<ChoiceList label="Площадки получателя" choices={options} selected={validChannels} change={setChannels} names={platforms}/>:<p>У получателя нет настроенных площадок.</p>)}
    {rubrics.length>0 && <ChoiceList label="Допустимые рубрики" choices={rubrics} selected={validRubrics} change={setAllowed}/>}
    {version && !validRubrics.includes(version.tag) && <p role="status">Для передачи включите рубрику «{version.tag}».</p>}
    <label>Интервал после публикации источника, минут<input type="number" min="0" max="43200" step="1" required value={interval} onChange={e=>setInterval(e.target.value)}/></label>
    <label className="wide">Инструкция получателю<textarea rows={3} maxLength={4000} value={instructions} onChange={e=>setInstructions(e.target.value)}/></label>
    <button className="primary" disabled={!version || !target || !validChannels.length || !validRubrics.includes(version?.tag)}>Предложить согласованную версию</button>
  </fieldset></form>
}

function TransferRow({row,incoming,editable,busy,orgNames,review,onOpen}){
  const [title,setTitle]=useState(row.title || ''),[body,setBody]=useState(row.mode==='adapt'?row.body || '':'')
  const counterpart=incoming?row.sourceOrg:row.targetOrg
  const other=orgNames.get(counterpart) || organizations[counterpart] || counterpart
  const pending=row.status==='offered'
  const editText=incoming && editable && pending && row.mode!=='exact'
  async function accept(event){
    event.preventDefault()
    const result={decision:'accept'}
    if(editText && title.trim()!==row.title)result.title=title.trim()
    if(editText && (row.mode==='independent' || body!==row.body))result.body=body
    await review(row.id,result)
  }
  return <li><details className="rounded border p-3"><summary>{row.title} · {other} · {statusNames[row.status] || row.status}</summary>
    <dl><dt>Согласованная версия источника</dt><dd>{row.sourceRevision} · {row.tag}</dd>
      <dt>Режим</dt><dd>{modeNames[row.mode] || row.mode}</dd>
      <dt>Площадки получателя</dt><dd>{row.platforms.map(channel=>platforms[channel] || channel).join(', ')}</dd>
      <dt>Интервал после публикации источника</dt><dd>{row.intervalMinutes} мин.</dd>
      {row.offeredAt && <><dt>Предложено</dt><dd>{timeFormat.format(new Date(row.offeredAt))} МСК</dd></>}
      {row.instructions && <><dt>Инструкция</dt><dd className="whitespace-pre-wrap">{row.instructions}</dd></>}
    </dl>
    <details><summary>Согласованный текст источника</summary><p className="whitespace-pre-wrap">{row.body || 'Текст версии пуст.'}</p></details>
    {incoming && editable && pending && <form onSubmit={accept}><fieldset className="fields" disabled={busy}>
      {editText && <><label className="wide">Заголовок получателя<input required maxLength={180} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label className="wide">{row.mode==='independent'?'Самостоятельный текст получателя':'Адаптированный текст'}<textarea rows={5} required={row.mode==='independent'}
          maxLength={30000} value={body} onChange={e=>setBody(e.target.value)}/></label></>}
      <button className="primary" disabled={editText && (!title.trim() || (row.mode==='independent' || body!==row.body) && !body.trim())}>Принять в черновики</button>
      <button type="button" className="secondary" onClick={()=>review(row.id,{decision:'decline'})}>Отклонить предложение</button>
    </fieldset></form>}
    {incoming && row.targetMaterialId && <button className="secondary" disabled={busy} onClick={()=>onOpen(row.targetMaterialId)}>Открыть карточку получателя</button>}
  </details></li>
}

function TransferPanel({organization,onOpen}){
  const base='/organizations/'+encodeURIComponent(organization.id)+'/transfers'
  const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const lock=useRef(false),sequence=useRef(0)
  const editable=['editor','approver','admin'].includes(organization.role)
  useEffect(()=>{
    let active=true
    const n=++sequence.current
    api(base).then(value=>{if(active && n===sequence.current)setData(value)}).catch(e=>{if(active && n===sequence.current)setError(e.message)})
    return ()=>{active=false}
  },[base])
  async function refresh(){
    const n=++sequence.current
    const value=await api(base)
    if(n===sequence.current)setData(value)
  }
  async function perform(task){
    if(lock.current)return false
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await task();return true}catch(e){setError(e.message);return false}
    finally{lock.current=false;setBusy(false)}
  }
  function submit(payload){
    return perform(async()=>{await api(base,'POST',payload);await refresh();setNotice('Предложение отправлено получателю')})
  }
  function review(id,payload){
    return perform(async()=>{
      const result=await api(base+'/'+encodeURIComponent(id)+'/review','POST',payload)
      await refresh()
      if(payload.decision==='accept' && result.id){setNotice('Карточка получателя создана');await onOpen(result.id)}
      else setNotice('Предложение отклонено')
    })
  }
  const names=new Map((data?.organizations || []).map(org=>[org.id,org.name]))
  return <div className="grid gap-3">
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <button className="secondary" disabled={busy} onClick={()=>perform(refresh)}>Обновить передачи</button>
    {!data && !error && <p role="status">Загружаем передачи…</p>}
    {data && <>
      <TransferRule organization={organization} data={data} onUpdated={refresh}/>
      {editable && <OfferForm organization={organization} data={data} busy={busy} submit={submit}/>}
      {['inbox','outbox'].map(key=>{
        const incoming=key==='inbox'
        return <section key={key} aria-label={incoming?'Входящие передачи':'Исходящие передачи'}>
          <h3>{incoming?'Входящие предложения':'Исходящие предложения'} · {data[key].length}</h3>
          {data[key].length?<ul className="grid gap-2">{data[key].map(row=><TransferRow key={row.id} row={row}
            incoming={incoming} orgNames={names} busy={busy} editable={editable} review={review} onOpen={id=>perform(()=>onOpen(id))}/>)}</ul>:
            <p>{incoming?'Входящих предложений пока нет.':'Исходящих предложений пока нет.'}</p>}
        </section>
      })}
    </>}
  </div>
}

export function InteragencyTransfers({organization,onOpen}){
  const [visited,setVisited]=useState(false)
  return <details onToggle={e=>{if(e.target===e.currentTarget && e.currentTarget.open)setVisited(true)}}>
    <summary>Межведомственная передача материалов</summary>
    {visited && <TransferPanel key={organization.id} organization={organization} onOpen={onOpen}/>}
  </details>
}
