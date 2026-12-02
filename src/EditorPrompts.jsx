import {taskLabels,contextLabels,editorialTasks} from './editorial-tasks'
import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

export const memoryKinds={correction:'Исправление',error:'Типовая ошибка ИИ',name:'Обязательное наименование',headline:'Предпочтительный заголовок',return:'Причина возврата',forbidden:'Запрещённая формулировка',wording:'Удачная формулировка'}
const actions={...taskLabels,generate:'Генерация текста',adapt:'Адаптация для площадок',revise:'Правка фрагмента',review:'Рецензия',hashtags:'Хештеги','feed-topics':'Темы по источнику'}

export function EditorPrompts({organization}){
  const [open,setOpen]=useState(false),[action,setAction]=useState('generate')
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Промты редактора</summary>
    <label>Операция<select value={action} onChange={event=>setAction(event.target.value)}>
      {Object.entries(actions).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {open && <PromptVersions action={action} key={organization+'/'+action} path={'/organizations/'+encodeURIComponent(organization)+'/editor-prompts/'+action}/>}
  </details>
}

function PromptVersions({path,action}){
  const [schema,setSchema]=useState('')
  const [required,setRequired]=useState([]),[sections,setSections]=useState('')
  const [base,setBase]=useState(''),[rows,setRows]=useState([]),[more,setMore]=useState(false)
  const [text,setText]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [reload,setReload]=useState(0)
  const current=rows[0]
  useEffect(()=>{
    let active=true
    setBusy(true)
    api(path).then(value=>{
      if(active){setSchema(value.rows[0]?.result_schema?JSON.stringify(value.rows[0].result_schema,null,2):'');setBase(value.base);setRows(value.rows);setMore(value.rows.length===20);setText(value.rows[0]?.instruction??value.base);setRequired(value.rows[0]?.required_context??[]);setSections((value.rows[0]?.result_sections??[]).join('\n'))}
    }).catch(e=>{if(active)setMessage(e.message)}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false}
  },[path,reload])
  async function save(){
    setBusy(true)
    try{
      const saved=await api(path,'PUT',{revision:current?.revision??0,instruction:text,result_schema:schema.trim()?JSON.parse(schema):null,required_context:required,result_sections:sections.split('\n').map(s=>s.trim()).filter(Boolean)})
      setMessage('Утверждена версия '+saved.revision)
      setReload(value=>value+1)
    }catch(e){setMessage(e.message);setBusy(false)}
  }
  async function older(){
    setBusy(true)
    try{
      const page=await api(path+'?before='+rows.at(-1).revision)
      setRows(previous=>[...previous,...page.rows]);setMore(page.rows.length===20)
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  return <div>
    <p>{base && (current?'Действует версия '+current.revision:'Действует встроенный промт')}</p>
    <label>Инструкция для модели<textarea rows={4} maxLength={4000} value={text} disabled={busy || !base} onChange={e=>setText(e.target.value)}/></label>
    <fieldset><legend>Обязательные входы промта</legend>{Object.entries(contextLabels).map(([key,label])=><label key={key}><input type="checkbox" checked={required.includes(key)} onChange={e=>setRequired(previous=>e.target.checked?[...previous,key]:previous.filter(v=>v!==key))}/>{label} · {'{'+key+'}'}</label>)}</fieldset>
    {editorialTasks[action] && <label>Разделы ответа, по одному в строке<textarea value={sections} placeholder={editorialTasks[action][2].join('\n')} onChange={e=>setSections(e.target.value)}/></label>}
    {editorialTasks[action] && <label>Схема результата в JSON Schema<textarea value={schema} onChange={e=>setSchema(e.target.value)} placeholder={'{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}'}/></label>}
    {current && <p>{current.login} · {new Date(current.approved_at).toLocaleString('ru-RU')}</p>}
    <button type="button" className="secondary" disabled={busy || !base || !text.trim()} onClick={save}>Утвердить промт</button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setReload(value=>value+1)}>Загрузить текущий промт</button>
    {rows.length>0 && <details><summary>Предыдущие версии промта</summary>
      <ul>{rows.slice(1).map(row=><li key={row.revision}><details><summary>Версия {row.revision} · {row.login} · {new Date(row.approved_at).toLocaleString('ru-RU')}</summary><p>{row.instruction}</p>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{setSchema(row.result_schema?JSON.stringify(row.result_schema,null,2):'');setText(row.instruction);setRequired(row.required_context??[]);setSections((row.result_sections??[]).join('\n'))}}>Взять текст этой версии</button></details></li>)}</ul>
      {more && <button type="button" className="secondary" disabled={busy} onClick={older}>Более ранние версии</button>}
      <button type="button" className="secondary" disabled={busy} onClick={()=>setText(base)}>Взять встроенный промт</button>
    </details>}
    {base && <ComparePrompts key={current?.revision??0} path={path} rows={rows} draft={text} schema={schema} required={required} sections={sections}/>}
    <p role="status">{message}</p>
  </div>
}

function ComparePrompts({path,rows,draft,schema,required,sections}){
  const [title,setTitle]=useState(''),[body,setBody]=useState('')
  const [category,setCategory]=useState(''),[brief,setBrief]=useState(''),[facts,setFacts]=useState('[]'),[evidence,setEvidence]=useState('[]')
  const [first,setFirst]=useState(0),[second,setSecond]=useState(rows[0]?.revision??-1)
  const [results,setResults]=useState([]),[busy,setBusy]=useState(false)
  const options=[...rows.map(row=>row.revision),0,-1]
  const labelFor=n=>n===-1?'Черновик инструкции':n?'Промт v'+n:'Встроенный промт'
  async function compare(event){
    event.preventDefault()
    setResults([]);setBusy(true)
    try{
      for(const revision of [first,second]){
        let value
        try{
          const {editorialContext,...answer}=await api(path+'/preview','POST',{...(revision===-1?{instruction:draft,result_schema:schema.trim()?JSON.parse(schema):null,required_context:required,result_sections:sections.split('\n').map(s=>s.trim()).filter(Boolean)}:{revision}),title,body,category,brief,facts:JSON.parse(facts),evidence:JSON.parse(evidence)})
          value=JSON.stringify(answer,null,2)
        }catch(e){value=e.message}
        setResults(previous=>[...previous,{revision,value}])
      }
    }finally{setBusy(false)}
  }
  return <details><summary>Сравнить ответы на одном примере</summary>
    <form className="fields" onSubmit={compare}><fieldset className="wide grid gap-2" disabled={busy}>
      <label>Тема примера<input required maxLength={180} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Текст примера<textarea required maxLength={30000} value={body} onChange={e=>setBody(e.target.value)}/></label>
      <details><summary>Контекст примера</summary><label>Рубрика<input value={category} onChange={e=>setCategory(e.target.value)}/></label>
        <label>Редакционное задание<textarea value={brief} onChange={e=>setBrief(e.target.value)}/></label>
        <label>Выдержки в JSON (date, excerpt)<textarea value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
        <label>Факты в JSON (claim, verified, source)<textarea value={facts} onChange={e=>setFacts(e.target.value)}/></label></details>
      {[[first,setFirst,'Первая версия'],[second,setSecond,'Вторая версия']].map(([value,set,label])=>
        <label key={label}>{label}<select value={value} onChange={e=>set(Number(e.target.value))}>
          {options.map(n=><option key={n} value={n}>{labelFor(n)}</option>)}
        </select></label>)}
      <p>Два запроса к локальной модели учитываются в бюджете организации. Для примера выбрана площадка Telegram.</p>
      <button type="submit" className="secondary" disabled={first===second || ([first,second].includes(-1) && !draft.trim()) || !body.trim() || !title.trim()}>Получить два ответа</button>
    </fieldset></form>
    <div aria-live="polite">{results.map(row=><div key={row.revision}>
      <strong>{labelFor(row.revision)}</strong><p className="whitespace-pre-wrap">{row.value}</p>
    </div>)}</div>
  </details>
}

export function EditorialContext({value}){
  if(!value)return null
  return <details><summary>Промт и правила этого ответа</summary>
    <p>{actions[value.action]} · {value.model}</p>
    <strong>{value.promptRevision?'Промт v'+value.promptRevision:'Встроенный промт'}</strong>
    <p className="whitespace-pre-wrap">{value.instruction}</p>
    {value.styleExamples?.map(example=><div key={example.platform}>
      <strong>Пример стиля · {platforms[example.platform]||example.platform}</strong>
      <p>{example.rule}</p><blockquote>{example.excerpt}</blockquote>
      {/^https?:\/\//i.test(example.url) && <a href={example.url} target="_blank" rel="noreferrer">Открыть архивную публикацию</a>}
    </div>)}
    {value.rulesRevision>0 && <><strong>Правила v{value.rulesRevision}</strong><p className="whitespace-pre-wrap">{value.rules}</p></>}
  </details>
}

export function CorrectionRule({path,revision,disabled,onSaved}){
  const [category,setCategory]=useState('correction'),[reason,setReason]=useState('')
  const [before,setBefore]=useState(''),[after,setAfter]=useState(''),[rule,setRule]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function submit(event){
    event.preventDefault()
    setBusy(true);setError('')
    try{
      const row=await api(path+'/corrections','POST',{revision,before,after,rule,category,reason})
      onSaved(row);setBefore('');setAfter('');setRule('')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <details><summary>Запомнить конкретную правку</summary>
    <form className="fields" onSubmit={submit}><fieldset className="wide" disabled={busy || disabled}>
      <label>Категория памяти<select value={category} onChange={e=>setCategory(e.target.value)}>{Object.entries(memoryKinds).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      <label>Основание или причина возврата<input value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
      <label>Исходная формулировка<textarea maxLength={2000} required value={before} onChange={e=>setBefore(e.target.value)}/></label>
      <label>Исправленная формулировка<textarea maxLength={2000} required value={after} onChange={e=>setAfter(e.target.value)}/></label>
      <label>Правило для следующих материалов<textarea maxLength={1000} required value={rule} onChange={e=>setRule(e.target.value)}/></label>
      <button type="submit" className="secondary" disabled={!before.trim() || !after.trim() || before.trim()===after.trim() || !rule.trim()}>Утвердить правку как правило</button>
    </fieldset></form>
    {error && <p role="alert">{error}</p>}
  </details>
}
