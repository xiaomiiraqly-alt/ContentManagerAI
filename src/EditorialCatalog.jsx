import {useEffect,useState} from 'react'
import {api} from './Access'
import {uploadOriginal} from './original-upload'
import {editorialFields,setupSteps,inheritedRules,versionWarnings} from './editorial-fields'
import {effectivePlatformFiles,publicationText} from './editor-data'

export function useCatalog(org){
  const [result,setResult]=useState(null),[error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setResult(null);setError('')
    if(org)api('/organizations/'+encodeURIComponent(org)+'/editorial-catalog').then(data=>{if(active)setResult({...data,org})}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[org])
  return [result?.org===org?result:null,error,setResult]
}

export function FieldList({kind,value,onChange,org,structures=[]}){
  const [message,setMessage]=useState('')
  return Object.entries(editorialFields[kind]).map(([key,label])=>{
    const change=v=>onChange({...value,[key]:v})
    if(['logo','brandbook'].includes(key))return <label key={key}>{label}
      {value[key] && <a href={'/api/assets/'+encodeURIComponent(value[key])+'/download'}>Скачать файл</a>}
      <input type="file" accept={key==='logo'?'image/*':undefined} onChange={async event=>{
        const file=event.target.files?.[0];if(!file)return
        try{setMessage('Загрузка…');const asset=await uploadOriginal(file,org);change(asset.id);setMessage('Файл загружен. Сохраните изменения.')}
        catch(e){setMessage(e.message)}
      }}/>{value[key]&&<button type="button" onClick={()=>change('')}>Отвязать файл</button>}<small role="status">{message}</small></label>
    if(key==='structure')return <label key={key}>{label}<select value={value[key]||''} onChange={e=>change(e.target.value)}><option value="">Не задана</option>{structures.map(s=><option key={s.title}>{s.title}</option>)}</select></label>
    if(key==='externalSearch'||key==='sourceRequired')return <label key={key}>{label}<select value={value[key]||''} onChange={e=>change(e.target.value)}>
      <option value="">По умолчанию</option>{key==='externalSearch'?<><option value="deny">Только локальные источники</option><option value="allow">По явному запросу редактора</option></>:<option value="yes">Требовать выдержку с источником</option>}</select></label>
    if(key==='approval')return <label key={key}>{label}<select value={value[key]||''} onChange={e=>change(e.target.value)}><option value="">Обычный маршрут</option><option value="review">Обязательно передать на проверку</option></select></label>
    if(kind==='rubric' && key==='priority')return <label key={key}>{label}<select value={value[key]||''} onChange={e=>change(e.target.value)}>
      {['','Высокий','Обычный','Низкий',...(value[key]?[value[key]]:[])].filter((v,i,a)=>a.indexOf(v)===i).map(v=><option key={v} value={v}>{v||'Не задан'}</option>)}</select></label>
    const numeric=['maxLength','maxFiles','interval','facts','media'].includes(key)
    return <label key={key}>{label}<input type={numeric?'number':'text'} min={numeric?0:undefined} maxLength={2000}
      placeholder={['color','palette'].includes(key)?'#176648':kind==='rubric'?{season:'Номера месяцев, например 3 4 5',schedule:'Дни недели 1–7, например 1 4',frequency:'Публикаций за 7 дней',channels:'telegram vk max'}[key]:undefined} value={value[key]||''} onChange={e=>change(e.target.value)}/></label>
  })
}

const setupLinks={
  profile:[['#settings','Профиль организации']],channels:[['#settings/channels','Заполнить реквизиты'],['#settings/delivery','Проверить подключения']],
  providers:[['#settings/ai','Поставщики и проверка']],models:[['#settings/ai','Модели и лимиты']],
  catalog:[['#settings/rubrics','Рубрики'],['#templates','Шаблоны']],archive:[['#settings/archives','Архив']],
  planning:[['#calendar/matrix','Матрица'],['#calendar/series','Серии']],
  staff:[['#settings/staff','Сотрудники'],['#settings/rubrics','Маршруты рубрик']],
  generation:[['#calendar','Открыть редактор в календаре']],placement:[['#settings/delivery','Разрешения и доставка'],['#calendar','Открыть согласованный материал']]
}

function SettingsRecord({org,kind,scope,record,onSaved,structures}){
  const [value,setValue]=useState(record?.value||{}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const [revision,setRevision]=useState(record?.revision||0),[trials,setTrials]=useState({})
  async function loadTrials(type){
    try{const items=await api('/organizations/'+org+'/editorial-catalog/trials?type='+type)
      setTrials(old=>({...old,[type]:items}));setMessage(items.length?'Выберите выполненную операцию.':'Успешных операций в этой организации пока нет.')
    }catch(error){setMessage(error.message)}
  }
  async function save(){
    setBusy(true);setMessage('')
    try{
      const data=await api('/organizations/'+org+'/editorial-catalog?'+new URLSearchParams({kind,scope}),'PUT',{revision,value})
      setRevision(data.revision);onSaved(data);setMessage('Сохранена версия '+data.revision)
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  return <fieldset disabled={busy} className="fields">{kind==='setup'?Object.entries(setupSteps).map(([id,title])=>
    <div key={id}><label>{title}<select value={value[id]||''} onChange={e=>{const next={...value};if(e.target.value)next[id]=e.target.value;else delete next[id];setValue(next)}}>
      <option value="">Предстоит</option><option value="done">Проверено владельцем</option><option value="later">Продолжить позднее</option></select></label> {['generation','placement'].includes(id)&&<><button type="button" className="secondary" onClick={()=>loadTrials(id)}>Выбрать результат пробы</button>
      {value[id+'Proof']&&<small>Операция {value[id+'Proof']}</small>}{trials[id]&&<select aria-label={'Результат: '+title} value={value[id+'Proof']||''} onChange={e=>setValue({...value,[id]:'done',[id+'Proof']:e.target.value})}><option value="">Выберите операцию</option>{trials[id].map(r=><option key={r.id} value={r.id}>{r.label||r.id} · {new Date(r.at).toLocaleString('ru')}</option>)}</select>}</>} {setupLinks[id].map(([href,name])=><a key={href} className="secondary" href={href}>{name}</a>)}</div>):
    <FieldList kind={kind} value={value} onChange={setValue} org={org} structures={structures}/>}
    <button type="button" className="secondary" onClick={save}>Сохранить настройки</button><span role="status">{message}</span></fieldset>
}

export function CatalogSettings({org,channels,rubrics}){
  const [data,error,setData]=useCatalog(org.id),[selection,setSelection]=useState('profile/'),[platform,setPlatform]=useState('telegram'),[tag,setTag]=useState('')
  if(error)return <p role="alert">{error}</p>
  if(!data)return null
  const [kind,prefix]=selection.split('/')
  const available=channels.filter(c=>c.org_id===org.id),rubricList=rubrics.filter(r=>r.org_id===org.id && r.state==='active')
  const chan=available.find(c=>c.platform===platform)?.platform||available[0]?.platform||''
  const category=rubricList.find(r=>r.name===tag)?.name||rubricList[0]?.name||''
  const scope=kind==='channel'?chan:prefix==='rubric:'?prefix+category:prefix==='channel:'?prefix+chan:prefix
  const record=data.settings.find(r=>r.kind===kind&&r.scope===scope)
  const layers=['workspace','organization','rubric:'+category,'channel:'+chan].map(key=>[key,data.settings.find(r=>r.kind==='layer'&&r.scope===key)?.value])
  const {values,conflicts}=inheritedRules(layers)
  return <details><summary>Редакционный профиль и мастер настройки</summary>
    <label>Раздел<select value={selection} onChange={e=>setSelection(e.target.value)}>
      {Object.entries({'profile/':'Профиль организации','setup/':'Этапы первоначальной настройки','channel/':'Параметры канала','layer/workspace':'Правила рабочего пространства','layer/organization':'Правила организации','layer/rubric:':'Шаблон рубрики','layer/channel:':'Шаблон канала'}).map(([key,v])=><option key={key} value={key}>{v}</option>)}</select></label>
    {(kind==='channel'||kind==='layer') && <label>Канал<select value={chan} onChange={e=>setPlatform(e.target.value)}>{available.map(c=><option key={c.id} value={c.platform}>{c.display_name||c.platform}</option>)}</select></label>}
    {kind==='layer' && <label>Рубрика<select value={category} onChange={e=>setTag(e.target.value)}>{rubricList.map(r=><option key={r.id}>{r.name}</option>)}</select></label>}
    <SettingsRecord key={[kind,scope,org.id].join('/')} org={org.id} kind={kind} scope={scope} record={record} structures={data.structures}
      onSaved={item=>setData(last=>({...last,settings:[...last.settings.filter(r=>r.kind!==kind||r.scope!==scope),item]}))}/>
    {kind==='layer' && <details><summary>Применяемые правила и конфликты</summary>{Object.entries(values).map(([k,v])=><p key={k}>{editorialFields.layer[k]} — {v}</p>)}
      {conflicts.map(c=><p role="status" key={c.scope+c.key}>{editorialFields.layer[c.key]} изменено на уровне {c.scope}: «{c.previous}» → «{c.value}»</p>)}</details>}
  </details>
}

export function TextEditions({id,draft,onRestore}){
  const [rows,setRows]=useState([]),[selected,select]=useState(''),[message,setMessage]=useState(''),[more,setMore]=useState(false)
  async function load(next=false){
    try{
      const result=await api('/posts/'+id+'/text-editions'+(next?'?before='+rows.at(-1).revision:''))
      setRows(next?[...rows,...result]:result);setMore(result.length===20);setMessage('')
    }catch(e){setMessage(e.message)}
  }
  const row=rows.find(r=>String(r.revision)===selected)
  return <details onToggle={e=>{if(e.currentTarget.open)load()}}><summary>История текстовых редакций</summary>
    <label>Редакция<select value={selected} onChange={e=>select(e.target.value)}><option value="">Выберите версию</option>{rows.map(r=><option key={r.revision} value={r.revision}>{r.revision} · {new Date(r.saved_at).toLocaleString('ru')}</option>)}</select></label>
    {more&&<button type="button" onClick={()=>load(true)}>Более ранние версии</button>}
    {row&&<><div className="fields">{[['Текущая',draft],['Выбранная',row.snapshot]].map(([label,entry])=><section key={label}><h4>{label}</h4>
      <strong>{entry.title}</strong><pre className="whitespace-pre-wrap">{entry.body}</pre><p>{entry.hashtags}</p>
      {Object.entries(entry.versions||{}).map(([p,t])=><details key={p}><summary>{p}</summary><pre className="whitespace-pre-wrap">{t}</pre></details>)}</section>)}</div>
      <button type="button" className="secondary" onClick={()=>onRestore(row.snapshot)}>Восстановить текст этой редакции</button></>}
    <span role="status">{message}</span></details>
}

export function StructureFields({data,draft,current,updateBody}){
 const [chosen,setChosen]=useState(''),[answers,setAnswers]=useState({}),[strict,setStrict]=useState(true)
 const [filling,setFilling]=useState(false),[message,setMessage]=useState('')
 if(!data)return null
 const scope=['workspace','organization','rubric:'+draft.tag,'channel:'+current]
 const {values}=inheritedRules(scope.map(s=>[s,data.settings.find(r=>r.kind==='layer'&&r.scope===s)?.value]))
 const title=chosen||values.structure||data.structures[0]?.title
 const structure=data.structures.find(s=>s.title===title)
 if(!structure)return null
 const fields=structure.sections,filled=answers[title]||{}
 const result=fields.map(f=>f+'\n'+(filled[f]?.trim()||'[Заполнить: '+f+']')).join('\n\n')
 async function fill(){
   setFilling(true);setMessage('')
   try{
     const {answers:parts}=await api('/organizations/'+draft.organization+'/editorial-catalog/structure-fill','POST',
       {title:draft.title,structure:title,category:draft.tag||'',platform:current,source:draft.body})
     setAnswers(prev=>({...prev,[title]:{...parts,...Object.fromEntries(Object.entries(prev[title]||{}).filter(([,v])=>v?.trim()))}}))
     setMessage('Подобрано выдержек из исходника: '+Object.keys(parts).length+'. Проверьте разделы перед вставкой.')
   }catch(e){setMessage(e.message)}finally{setFilling(false)}
 }
 return <details><summary>Заполнить текстовую схему</summary><label>Схема<select value={title} onChange={e=>setChosen(e.target.value)}>{data.structures.map(s=><option key={s.title}>{s.title}</option>)}</select></label>
 <button type="button" className="secondary" disabled={filling||!draft.body?.trim()||!draft.title?.trim()||!current} onClick={fill}>Заполнить выдержками из общего текста с ИИ</button><span role="status">{message}</span>
 {fields.map(f=><label key={f}>{f}<textarea value={filled[f]||''} onChange={e=>setAnswers({...answers,[title]:{...filled,[f]:e.target.value}})}/></label>)}
 <label><input type="checkbox" checked={strict} onChange={e=>setStrict(e.target.checked)}/> Требовать заполнения всех разделов</label>
 <pre className="whitespace-pre-wrap">{result}</pre><button type="button" className="secondary" disabled={strict&&fields.some(f=>!filled[f]?.trim())}
 onClick={()=>{if(!draft.body||window.confirm('Заменить общий текст заполненной схемой?'))updateBody(result,strict?{title,sections:fields}:null)}}>Вставить в общий текст</button>
 {draft.strictStructure&&<button type="button" className="secondary" onClick={()=>updateBody(draft.body,null)}>Снять обязательную схему «{draft.strictStructure.title}»</button>}</details>
}

export function PreviewChecks({draft,platform,data,rubric,post,dirty}){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false)
 const key=[post?.id,post?.revision,platform].join('/')
 async function validate(){
   setBusy(true)
   try{const response=await api('/posts/'+post.id+'/preflight?'+new URLSearchParams({channel:platform,revision:post.revision}))
     setResult({key,text:response.reasons.join(' ')||'Содержимое проверено для этой версии. Вложений: '+response.checked+'.'})
   }catch(e){setResult({key,text:e.message})}finally{setBusy(false)}
 }
 const channel=data?.settings.find(s=>s.kind==='channel'&&s.scope===platform)?.value
 const files=effectivePlatformFiles(draft,platform)
 if(draft.image&&!draft.imageAssetId)files.unshift({name:'image.jpg'})
 return <>{versionWarnings(draft,platform,publicationText(draft,platform),files,channel,rubric).map((w,i)=><p role="status" key={i}>{w}</p>)}
 {post?.id&&<button type="button" className="secondary" disabled={busy||dirty} onClick={validate}>Проверить текст и файлы сохранённой версии</button>}
 {!dirty&&result?.key===key&&<p role="status">{result.text}</p>}</>
}

export function LayoutHistory({org,platform,scope,onSelect,standalone=false}){
  const [rows,setRows]=useState([]),[message,setMessage]=useState('')
  async function load(){
    try{
      const data=await api('/organizations/'+org+'/editorial-catalog/layouts?'+new URLSearchParams({platform,scope}))
      setRows(data);setMessage(data.length?'':'Сохранённых версий пока нет.')
    }catch(e){setMessage(e.message)}
  }
  useEffect(()=>{if(standalone)load()},[standalone,org,platform,scope])
  const versions=<>
    {rows.map(r=><details key={r.revision}><summary>Версия {r.revision} · {new Date(r.saved_at).toLocaleString('ru')}</summary>
      <pre className="whitespace-pre-wrap">{r.layout}</pre><p>{r.tag}</p>
      {onSelect&&<button type="button" className="secondary" onClick={()=>onSelect({layout:r.layout,tag:r.tag})}>Загрузить в форму</button>}</details>)}<p role="status">{message}</p>
  </>
  return standalone?<section><h2>Предыдущие макеты площадки</h2>{versions}</section>:
    <details onToggle={e=>{if(e.currentTarget.open)load()}}><summary>Предыдущие макеты площадки</summary>{versions}</details>
}
