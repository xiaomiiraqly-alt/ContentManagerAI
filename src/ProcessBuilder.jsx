import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {validateProcess} from './process-graph'

const kinds={attach:'Прикрепить результаты к версиям черновика',delivery:'Поставить согласованную версию в очередь доставки',search:'Поиск в проверенных документах',render:'Экспорт фотографий карточки',quality:'Контроль качества вложений и источников',fact:'Запись факта на проверку',handoff:'Передача на ручную выдачу',input:'Входные данные',template:'Сборка по шаблону',model:'Локальная ИИ-модель',approval:'Ручное подтверждение'}
const statuses={stopped:'Остановлен условием',continued:'Ошибка · продолжено по правилу',pending:'Ожидает зависимостей',waiting:'Нужно подтверждение',queued:'В очереди',running:'Выполняется',deferred:'Отложен',done:'Готово',skipped:'Пропущен по условию',failed:'Ошибка'}

function newDefinition(organization,preset='publication'){
  const nature=organization.id==='parks'
  const label=nature?'Маршрут на ООПТ':'Сообщение министерства'
  if(preset==='batch')return {id:crypto.randomUUID(),revision:0,blueprint:{name:'Пакетная подготовка · '+organization.name,steps:[
    {id:'card',label:'Исходная карточка',kind:'input',needs:[],template:''},
    {id:'copy',label:'Подготовка текста',kind:'model',model:'',promptVersion:'1',needs:['card'],template:'Подготовь текст публикации по карточке. Используй только сведения из карточки и её источников. Пробелы отметь для редактора. Карточка: {{card}}'},
    {id:'verify',label:'Ручная сверка фактов и ссылок',kind:'approval',needs:['copy','card'],template:'{{copy}}'},
    {id:'adapt',label:'Адаптация для площадок карточки',kind:'model',model:'',promptVersion:'1',needs:['verify','card'],template:'Подготовь отдельную подписанную версию для каждой площадки из карточки. Сохрани проверенные формулировки и ссылки. Проверенный текст: {{verify}}. Карточка: {{card}}'},
    {id:'release',label:'Редакционное согласование результата',kind:'approval',needs:['adapt'],template:'{{adapt}}'}
  ]}}
  if(preset==='scheduled-media')return {id:crypto.randomUUID(),revision:0,blueprint:{name:'Подготовка фото к плановой публикации',trigger:'calendar',steps:[
    {id:'media',label:'Подготовить копии фотографий',kind:'render',needs:[],template:'{{input}}'},
    {id:'attach',label:'Прикрепить копии к версиям',kind:'attach',needs:['media'],template:'{{media}}'},
    {id:'quality',label:'Проверить исходники и права',kind:'quality',needs:['attach'],template:'{{attach}}'},
    {id:'review',label:'Проверить результаты и согласовать',kind:'approval',needs:['quality'],template:'{{quality}}'},
    {id:'handoff',label:'Передать на ручную выдачу',kind:'handoff',needs:['review'],template:'{{review}}'}
  ]}}
  if(preset==='digest')return {id:crypto.randomUUID(),revision:0,blueprint:{name:nature?'Дайджест ООПТ':'Дайджест министерства',steps:[
    {id:'notes',label:'Сведения за период',kind:'input',needs:[],template:''},
    {id:'news',label:'Текст дайджеста',kind:'template',needs:['notes'],template:'За неделю\n\n{{notes}}'},
    {id:'facts',label:'Сверка сведений с источниками',kind:'approval',needs:['notes'],template:'{{notes}}'},
    {id:'release',label:'Согласование выпуска',kind:'approval',needs:['news','facts'],template:'{{news}}\n\nПроверенные сведения\n{{facts}}'}
  ]}}
  return {id:crypto.randomUUID(),revision:0,blueprint:{name:label,steps:[
    {id:'source',label:'Проверенные исходные сведения',kind:'input',needs:[],template:''},
    {id:'draft',label:'Основа публикации',kind:'template',needs:['source'],template:label+'\n\n{{source}}'},
    {id:'editor',label:'Редакционная проверка',kind:'approval',needs:['draft'],template:'{{draft}}'}
  ]}}
}

function StepFields({step,index,steps,onChange,onRename,onRemove}){
  const options=steps.filter((_,i)=>i!==index)
  const [typedId,setTypedId]=useState(step.id)
  return <fieldset className="fields rounded border p-3">
    <legend>{step.label || 'Новый этап'}</legend>
    <label>Название этапа<input value={step.label} onChange={e=>onChange({label:e.target.value})}/></label>
    <label>Идентификатор этапа<input value={typedId} onChange={e=>setTypedId(e.target.value)} onBlur={()=>{
      if(!onRename(typedId.trim()))setTypedId(step.id)
    }}/></label>
    <label>Операция<select value={step.kind} onChange={e=>{
      const kind=e.target.value
      onChange({kind,model:kind==='model'?(step.model || ''):undefined,promptVersion:kind==='model'?(step.promptVersion || '1'):undefined})
    }}>
      {Object.entries(kinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {options.length>0 && <fieldset className="grid gap-1"><legend>Дождаться этапов</legend>
      {options.map(other=><label key={other.id}><input type="checkbox" checked={step.needs.includes(other.id)} onChange={e=>{
        const needs=e.target.checked?[...step.needs,other.id]:step.needs.filter(id=>id!==other.id)
        onChange({needs,condition:needs.includes(step.condition?.step)?step.condition:undefined})
      }}/> {other.label || other.id}</label>)}
    </fieldset>}
    <label>Условие остановки всего сценария<select value={step.stopWhen?.operator||''} onChange={e=>onChange({stopWhen:e.target.value?{operator:e.target.value,value:step.stopWhen?.value||''}:undefined})}>
      <option value="">Не задано</option><option value="equals">Результат равен</option><option value="different">Результат отличается</option>
      <option value="contains">Результат содержит</option><option value="missing">Результат не содержит</option></select></label>
    {step.stopWhen && <label>Значение условия<input value={step.stopWhen.value} maxLength={2000} onChange={e=>onChange({stopWhen:{...step.stopWhen,value:e.target.value}})}/></label>}
    {step.kind==='delivery' && <label>Ключ площадки<input value={step.channel||''} onChange={e=>onChange({channel:e.target.value})} placeholder="telegram" required/></label>}
    {['model','render','quality','search','fact','handoff'].includes(step.kind) && <>
      <label>При ошибке<select value={step.onFailure||'stop'} onChange={e=>onChange({onFailure:e.target.value})}>
        <option value="stop">Ожидать редактора</option><option value="skip">Пропустить ветвь</option><option value="continue">Продолжить с текстом ошибки</option></select></label>
      {step.kind==='model' && <label>Максимум попыток при исчерпании квоты<input type="number" min="1" max="20" value={step.maxAttempts||''} placeholder="До восстановления квоты" onChange={e=>onChange({maxAttempts:e.target.value?Number(e.target.value):undefined})}/></label>}
    </>}
    {step.kind==='model' && <>
      <label>Локальная модель<input value={step.model || ''} placeholder="Из настроек учреждения" onChange={e=>onChange({model:e.target.value})}/></label>
      <label>Версия промта<input required value={step.promptVersion || ''} onChange={e=>onChange({promptVersion:e.target.value})}/></label>
    </>}
    {step.kind!=='input' && <label className="wide">{step.kind==='model'?'Промт модели':'Шаблон результата'}<textarea rows={3} value={step.template} onChange={e=>onChange({template:e.target.value})}/>
      <small>Доступны {['{{input}}',...step.needs.map(id=>'{{'+id+'}}')].join(', ')}</small></label>}
    {step.needs.length>0 && <label>Условие запуска<select value={step.condition?.step || ''} onChange={e=>
      onChange({condition:e.target.value?{step:e.target.value,equals:step.condition?.equals || ''}:undefined})}>
      <option value="">После выполнения зависимостей</option>
      {step.needs.map(id=><option value={id} key={id}>По результату этапа {id}</option>)}
    </select></label>}
    {step.condition && <label>Результат должен равняться<input value={step.condition.equals} onChange={e=>onChange({condition:{...step.condition,equals:e.target.value}})}/></label>}
    <button className="secondary" type="button" onClick={onRemove}>Убрать этап</button>
  </fieldset>
}

function RunView({run,busy,editable,canApprove,act}){
  const [edits,setEdits]=useState({})
  const [newInput,setNewInput]=useState(run.input)
  const previousInput=useRef(run.input)
  useEffect(()=>{
    const before=previousInput.current
    previousInput.current=run.input
    setNewInput(value=>value===before?run.input:value)
  },[run.input])
  const complete=run.blueprint.steps.every(step=>!run.state[step.id]?.held && ['done','skipped'].includes(run.state[step.id]?.status))
  return <details className="rounded border p-3"><summary>{run.blueprint.name} · {run.paused?'Приостановлен':complete?'Завершён':'В работе'} · {run.id.slice(0,8)}</summary>
    <p className="whitespace-pre-wrap">Входные данные · {run.input}</p>
    {editable && <details><summary>Изменить исходные данные</summary>
      <label>Новые входные данные<textarea rows={3} value={newInput} onChange={e=>setNewInput(e.target.value)}/></label>
      <p>Зависимые этапы пересчитаются. Прежние подтверждения этих этапов потребуется получить заново.</p>
      <button className="secondary" disabled={busy || newInput===run.input} onClick={()=>act(run,'change-input',undefined,undefined,newInput)}>Применить к запуску</button>
    </details>}
    {!!run.journal?.length && <details><summary>Журнал выполнения</summary><ol>{run.journal.map(event=><li key={event.id}>
      {new Date(event.happened_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК · {event.step} · {statuses[event.state]||event.state}
    </li>)}</ol></details>}
    {!!run.usage?.length && <details><summary>Модель и расход по шагам</summary><ul>{run.usage.map(op=><li key={op.id}>
      {op.process_step_id} · {op.model||'Модель не сообщена'} · {op.tokens==null?'Расход неизвестен':op.tokens+' токенов'} · {op.response_status||'Выполняется'}
    </li>)}</ul></details>}
    {run.revisions?.length>0 && <details><summary>История заменённых результатов</summary>
      {run.revisions.map(record=><details key={record.revision}><summary>Версия {record.revision} · {new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}).format(new Date(record.changed_at))} МСК</summary>
        <p className="whitespace-pre-wrap">{record.input}</p>{Object.entries(record.steps).map(([id,step])=>
          <div key={id}><strong>{run.blueprint.steps.find(item=>item.id===id)?.label || id} · {statuses[step.status]}</strong>
            <p className="whitespace-pre-wrap">{step.result ?? step.error}</p></div>)}
      </details>)}
    </details>}
    {editable && !complete && <button className="secondary" disabled={busy} onClick={()=>act(run,run.paused?'resume':'pause')}>
      {run.paused?'Возобновить сценарий':'Приостановить сценарий'}</button>}
    <ol>{run.blueprint.steps.map(step=>{
      const state=run.state[step.id] || {status:'pending'}
      const value=edits[step.id] ?? state.result ?? ''
      return <li key={step.id} className="grid gap-1 my-3"><strong>{step.label} · {statuses[state.status] || state.status}</strong>
        {state.held && <small>Ветвь на паузе{state.status==='running'?' · текущий запрос завершится':''}</small>}
        {editable && !run.paused && (state.held || !['done','skipped'].includes(state.status)) &&
          <button type="button" className="secondary" disabled={busy} onClick={()=>act(run,state.held?'release-step':'hold-step',step.id)}>
            {state.held?'Продолжить ветвь':'Приостановить ветвь'}</button>}
        {state.status==='stopped' && <p>{state.reason}</p>}
        {state.result!==undefined && <div className="whitespace-pre-wrap">{state.result}</div>}
        {step.kind==='model' && <small>Модель · {state.model || step.model || 'из настроек учреждения'} · Версия промта {step.promptVersion}</small>}
        {state.status==='deferred' && <p role="status">{state.reason || state.error || 'Причина отсрочки пока не указана'}</p>}
        {state.status!=='deferred' && state.error && <p role="alert">{state.error}</p>}
        {canApprove && !run.paused && !state.held && state.status==='waiting' && <label>Подтверждаемый результат<textarea value={value}
          onChange={e=>setEdits({...edits,[step.id]:e.target.value})}/><button type="button" className="secondary" disabled={busy || !value.trim()}
          onClick={()=>act(run,'approve',step.id,value)}>Подтвердить этап</button></label>}
        {editable && !run.paused && !state.held && state.status==='failed' && <button className="secondary" disabled={busy} onClick={()=>act(run,'retry',step.id)}>Повторить этап</button>}
      </li>
    })}</ol>
  </details>
}

function Builder({organization,open}){
  const base='/organizations/'+encodeURIComponent(organization.id)+'/processes'
  const editable=['editor','approver','admin'].includes(organization.role)
  const canApprove=['admin','approver'].includes(organization.role)
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [draft,setDraft]=useState(()=>newDefinition(organization)),[dirty,setDirty]=useState(false),[input,setInput]=useState('')
  const retry=useRef(null),requestNumber=useRef(0)
  const [pollError,setPollError]=useState('')
  const watch=(data?.runs || []).filter(run=>!run.paused && run.blueprint.steps.some(step=>
    ['model','search','render','quality','fact','handoff'].includes(step.kind) && (run.state[step.id]?.status==='running' || (!run.state[step.id]?.held && ['queued','deferred'].includes(run.state[step.id]?.status))))).map(run=>run.id).join(',')
  const poll=open && !busy && Boolean(watch)
  useEffect(()=>{
    let active=true
    const number=++requestNumber.current
    api(base).then(value=>{if(active && requestNumber.current===number)setData(value)})
      .catch(e=>{if(active && requestNumber.current===number)setError(e.message)})
    return ()=>{active=false}
  },[base])
  useEffect(()=>{
    if(!poll)return
    let active=true,timer
    async function read(){
      const number=++requestNumber.current
      try{
        const ids=watch.split(','),updated=new Map()
        for(let i=0;i<ids.length;i+=50){
          if(!active || requestNumber.current!==number)return
          const page=await api(base+'?'+new URLSearchParams({watch:ids.slice(i,i+50).join(',')}))
          for(const run of page.runs)updated.set(run.id,run)
        }
        if(active && requestNumber.current===number){
          setData(previous=>({...previous,runs:previous.runs.map(run=>updated.get(run.id) || run)}))
          setPollError('')
        }
      }catch(e){if(active && requestNumber.current===number)setPollError(e.message)}
      finally{if(active)timer=setTimeout(read,5000)}
    }
    timer=setTimeout(read,5000)
    return ()=>{active=false;clearTimeout(timer)}
  },[base,poll,watch])
  async function perform(task){
    ++requestNumber.current
    setBusy(true);setError('');setNotice('')
    try{await task()}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function refresh(){
    const number=++requestNumber.current
    const value=await api(base)
    const oldest=data?.runs.at(-1)
    if(oldest){
      // Keep every visible run mounted even when new runs fill the first page.
      while(value.nextCursor && requestNumber.current===number){
        const tail=value.runs.at(-1)
        if(tail.created_at<oldest.created_at || (tail.created_at===oldest.created_at && tail.id>=oldest.id))break
        const page=await api(base+'?'+new URLSearchParams({before:value.nextCursor}))
        value.runs.push(...page.runs)
        value.nextCursor=page.nextCursor
      }
      const boundary=value.runs.findIndex(run=>run.created_at<oldest.created_at || (run.created_at===oldest.created_at && run.id>=oldest.id))
      if(boundary>=49 && boundary<value.runs.length-1){
        const tail=value.runs[boundary]
        value.runs.length=boundary+1
        value.nextCursor=tail.created_at+','+tail.id
      }
    }
    if(requestNumber.current===number){setData(value);setPollError('')}
    return value
  }
  async function loadEarlier(){
    const number=++requestNumber.current
    const page=await api(base+'?'+new URLSearchParams({before:data.nextCursor}))
    if(requestNumber.current===number)setData(previous=>({...previous,runs:[...previous.runs,...page.runs],nextCursor:page.nextCursor}))
  }
  function change(patch){setDraft({...draft,blueprint:{...draft.blueprint,...patch}});setDirty(true);setNotice('')}
  const steps=draft.blueprint.steps
  function select(id,preset){
    if(dirty && !window.confirm('Оставить несохранённые изменения и открыть другой сценарий?'))return
    const saved=data?.definitions.find(row=>row.id===id)
    setDraft(saved || newDefinition(organization,preset));setDirty(false);setInput('');setNotice('');setError('')
  }
  function rename(index,id){
    const old=steps[index].id
    if(id===old)return true
    if(!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) || steps.some(row=>row.id===id)){
      setError('Используйте уникальный идентификатор из латинских букв, цифр, дефисов и подчёркиваний.');return false
    }
    change({steps:steps.map((row,i)=>({...row,id:i===index?id:row.id,needs:row.needs.map(key=>key===old?id:key),
      template:row.template.replaceAll('{{'+old+'}}','{{'+id+'}}'),
      condition:row.condition?.step===old?{...row.condition,step:id}:row.condition}))})
    setError('');return true
  }
  const problem=validateProcess(draft.blueprint)
  async function save(){
    await api(base,'POST',draft)
    const value=await refresh()
    const saved=value.definitions.find(row=>row.id===draft.id)
    if(saved){setDraft(saved);setDirty(false);setNotice('Сценарий сохранён')}
  }
  async function start(){
    const payload={definitionId:draft.id,revision:draft.revision,input}
    const signature=JSON.stringify(payload)
    if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()}
    await api(base+'/runs','POST',{id:retry.current.id,...payload})
    await refresh()
    retry.current=null;setNotice('Запуск сохранён')
  }
  function act(run,action,step,result,input){
    perform(async()=>{
      await api(base+'/runs/'+run.id,'POST',{action,revision:run.revision,step,result,input})
      await refresh()
    })
  }
  return <div className="grid gap-3">
    {pollError && <p role="status">Не удалось обновить состояние запуска · {pollError}</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <button className="secondary" disabled={busy} onClick={()=>perform(refresh)}>Обновить список сценариев и запусков</button>
    {data && <>
      <label>Сценарий<select disabled={busy} value={draft.revision?draft.id:''} onChange={e=>select(e.target.value)}>
        <option value="">Новый сценарий</option>
        {data.definitions.map(row=><option key={row.id} value={row.id}>{row.blueprint.name} · версия {row.revision}</option>)}
      </select></label>
      {editable && <div className="flex flex-wrap gap-2"><button className="secondary" disabled={busy} onClick={()=>select('','publication')}>Новый по образцу публикации</button>
        <button className="secondary" disabled={busy} onClick={()=>select('','scheduled-media')}>Подготовка фото по календарю</button>
        <button className="secondary" disabled={busy} onClick={()=>select('','digest')}>Новый по образцу дайджеста</button>
        <button className="secondary" disabled={busy} onClick={()=>select('','batch')}>Новый по образцу пакетной подготовки</button></div>}
      {(editable || draft.revision>0) && <fieldset disabled={busy || !editable} className="grid gap-2">
        <label>Когда запускать<select value={draft.blueprint.trigger||'manual'} onChange={e=>change({trigger:e.target.value})}><option value="manual">Вручную</option><option value="calendar">Для черновика в его плановую дату</option></select></label>
        <label>Название сценария<input value={draft.blueprint.name} onChange={e=>change({name:e.target.value})}/></label>
        {steps.map((row,i)=><StepFields key={draft.id+'/'+row.id} step={row} index={i} steps={steps} onRename={id=>rename(i,id)}
          onChange={patch=>change({steps:steps.map((step,j)=>i===j?{...step,...patch}:step)})}
          onRemove={()=>change({steps:steps.filter((_,j)=>i!==j).map(step=>({...step,needs:step.needs.filter(id=>id!==row.id),
            condition:step.condition?.step===row.id?undefined:step.condition}))})}/>)}
        {editable && <><button className="secondary" onClick={()=>{
          let n=steps.length+1
          while(steps.some(row=>row.id==='step'+n))n++
          change({steps:[...steps,{id:'step'+n,label:'Новый этап',kind:'template',template:'{{input}}',needs:[]}]})
        }}>Добавить этап</button>
        {problem && <p role="status">{problem}</p>}
        <button className="primary" disabled={busy || Boolean(problem)} onClick={()=>perform(save)}>Сохранить сценарий</button></>}
      </fieldset>}
      {editable && draft.revision>0 && <fieldset className="grid gap-2" disabled={busy || dirty}>
        <label>Входные данные запуска<textarea rows={3} value={input} onChange={e=>setInput(e.target.value)}/></label>
        <button className="secondary" onClick={()=>perform(start)}>Запустить сохранённую версию</button>
      </fieldset>}
      <h3>Запуски</h3>
      {data.runs.length?data.runs.map(run=><RunView key={run.id} run={run} busy={busy} editable={editable} canApprove={canApprove} act={act}/>):<p>Запусков пока нет.</p>}
      {data.nextCursor && <button className="secondary" disabled={busy} onClick={()=>perform(loadEarlier)}>Показать более ранние запуски</button>}
    </>}
  </div>
}

export function ProcessBuilder({organization}){
  const [visited,setVisited]=useState(false),[open,setOpen]=useState(false)
  return <details onToggle={event=>{if(event.target===event.currentTarget){setOpen(event.currentTarget.open);if(event.currentTarget.open)setVisited(true)}}}>
    <summary>Производственные сценарии</summary>{visited && <Builder key={organization.id} organization={organization} open={open}/>}
  </details>
}
