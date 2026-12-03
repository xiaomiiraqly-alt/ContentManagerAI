import {useRef,useState} from 'react'
import {FileText} from 'lucide-react'
import {TaskNavigation} from './TaskNavigation'
import {api} from './Access'
import {LayoutHistory,useCatalog} from './EditorialCatalog'
import {channelLabel} from './calendar'
import {defaultTemplate,renderTemplate,templateKey} from './editor-data'

const baseTemplate={layout:defaultTemplate,tag:'',revision:0}
const templateFields=['заголовок','текст','тег','хештеги','подпись']

export function TemplateLibrary({workspace,organization,onSaved,section}){
  const [legacy]=useState(()=>{
    try{return JSON.parse(localStorage.getItem(templateKey))||{}}catch{return {}}
  })
  const [chosenOrg,setChosenOrg]=useState(workspace.organizations[0]?.id||'')
  const [chosenPlatform,setChosenPlatform]=useState('telegram'),[chosenScope,setChosenScope]=useState('')
  const [drafts,setDrafts]=useState({}),[notices,setNotices]=useState({}),[saving,setSaving]=useState('')
  const orgId=organization==='all'?chosenOrg:organization
  const org=workspace.organizations.find(row=>row.id===orgId)
  const [catalog]=useCatalog(orgId)
  const channels=workspace.channels.filter(row=>row.org_id===orgId)
  const platform=channels.some(row=>row.platform===chosenPlatform)?chosenPlatform:channels[0]?.platform
  const entries=workspace.templates.filter(row=>row.org_id===orgId && row.platform===platform)
  const local=legacy?.[platform]??{}
  const scopes=[...new Set([...Object.keys(local).filter(Boolean),...workspace.rubrics.filter(row=>row.org_id===orgId && row.state==='active').map(row=>row.name),...entries.map(row=>row.scope).filter(Boolean)])]
  const scope=scopes.includes(chosenScope)?chosenScope:''
  const key=JSON.stringify([orgId,platform,scope])
  const stored=entries.find(row=>row.scope===scope)
  const fallback=local[scope]??entries.find(row=>row.scope==='')??local['']??baseTemplate
  const value=drafts[key]??{layout:(stored||fallback).layout,tag:(stored||fallback).tag,revision:stored?.revision??0}
  const editable=org?.role==='admin',notice=notices[key]
  const applied=stored||fallback
  const modified=value.layout!==applied.layout || value.tag!==applied.tag
  let version='Применяется стандартный шаблон.'
  if(stored)version='Сохранённая версия '+stored.revision
  else if(fallback===local[scope]||fallback===local[''])version='Применяется локальный шаблон редактора.'
  else if(scope && fallback!==baseTemplate)version='Применяется общий шаблон площадки.'
  const layoutInput=useRef(null)
  function insertField(name){
    const input=layoutInput.current
    const start=input.selectionStart,end=input.selectionEnd,token='{'+name+'}'
    if(input.value.length+token.length-(end-start)>input.maxLength)return
    update({layout:input.value.slice(0,start)+token+input.value.slice(end)})
    input.focus()
    requestAnimationFrame(()=>input.setSelectionRange(start+token.length,start+token.length))
  }
  function update(patch){
    setDrafts(previous=>({...previous,[key]:{...value,...patch}}))
    setNotices(previous=>({...previous,[key]:null}))
  }
  async function save(event){
    event.preventDefault()
    if(saving||!editable)return
    setSaving(key)
    try{
      const saved=await api('/organizations/'+orgId+'/template','PUT',{platform,scope,layout:value.layout,tag:value.tag,revision:value.revision})
      onSaved(saved)
      setDrafts(previous=>{const next={...previous};delete next[key];return next})
      setNotices(previous=>({...previous,[key]:{text:'Шаблон сохранён. Версия '+saved.revision+'.'}}))
    }catch(error){
      if(error.status===409){
        try{
          const latest=await api('/workspace')
          const server=latest.templates.find(row=>row.org_id===orgId && row.platform===platform && row.scope===scope)
          if(server){
            onSaved(server)
            setNotices(previous=>({...previous,[key]:{text:'На сервере появилась более новая версия. Ваш текст остался в форме.',server}}))
          }else throw error
        }catch(refreshError){setNotices(previous=>({...previous,[key]:{error:refreshError.message}}))}
      }else setNotices(previous=>({...previous,[key]:{error:error.message}}))
    }finally{setSaving('')}
  }
  return <main className="shell page template-library"><div className="page-heading"><h1>Шаблоны публикаций</h1></div>
    <TaskNavigation label="Работа с шаблонами" section={section} links={[['#templates','Макет канала'],['#templates/history','История версий'],['#templates/structures','Структуры текста']]}/>
    <section className="template-studio"><div className="template-scope">
      {organization==='all' && <label className="analysis-control">Организация шаблона<select value={orgId} onChange={e=>setChosenOrg(e.target.value)}>
        {workspace.organizations.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label className="analysis-control">Площадка шаблона<select value={platform||''} onChange={e=>setChosenPlatform(e.target.value)}>
        {channels.map(row=><option key={row.id} value={row.platform}>{channelLabel(row)}</option>)}</select></label>
      <label className="analysis-control">Рубрика шаблона<select value={scope} onChange={e=>setChosenScope(e.target.value)}>
        <option value="">Общий шаблон площадки</option>{scopes.map(item=><option key={item}>{item}</option>)}</select></label>
    </div>
    {section==='#templates/structures'?<section className="template-structures"><h2>Структуры текста</h2>
      {catalog?.structures.map(s=><article key={s.title}><h3>{s.title}</h3><ol>{s.sections.map(f=><li key={f}>{f}</li>)}</ol></article>)}
      {!catalog?.structures.length && <p>Пока нет доступных структур текста.</p>}</section>:
      !platform?<p className="template-empty">У организации пока нет каналов. <a href="#settings/channels">Настроить каналы</a></p>:
      section==='#templates/history'?<LayoutHistory key={key} standalone org={orgId} platform={platform} scope={scope} onSelect={editable?changes=>{update(changes);location.hash='#templates'}:undefined}/>:
      <form className="template-layout" onSubmit={save}>
      <div className="fields template-compose">
      <label className="wide template-layout-field">Макет публикации<textarea ref={layoutInput} value={value.layout} onChange={e=>update({layout:e.target.value})} readOnly={!editable} disabled={saving===key} maxLength={12000} required rows={7}/></label>
      {editable && <div className="wide template-tokens" role="group" aria-label="Вставить поле в макет">
        {templateFields.map(name=><button type="button" key={name} disabled={saving===key} onClick={()=>insertField(name)} aria-label={'Вставить поле «'+name+'»'}>{'{'+name+'}'}</button>)}
      </div>}
      <p className="wide template-note">Поле {'{текст}'} обязательно.</p>
      <label>Фиксированный тег<input value={value.tag} readOnly={!editable} disabled={saving===key} maxLength={180} onChange={e=>update({tag:e.target.value})}/></label>
      {editable?<button className="primary" disabled={Boolean(saving)||Boolean(notice?.server)}>Сохранить шаблон</button>:<p>Редактирование доступно администратору организации.</p>}
      {notice && <div className="wide" role={notice.error?'alert':'status'}>{notice.error||notice.text}
        {notice.server && <><pre className="whitespace-pre-wrap">{notice.server.layout}</pre><p>Тег на сервере: {notice.server.tag||'не задан'}</p>
          <div className="flex flex-wrap gap-2"><button type="button" className="secondary" onClick={()=>update({layout:notice.server.layout,tag:notice.server.tag,revision:notice.server.revision})}>Принять серверную версию</button>
            <button type="button" className="secondary" onClick={()=>update({revision:notice.server.revision})}>Продолжить с моим текстом</button></div></>}
      </div>}
      </div>
      <section className="template-example" aria-label="Пример публикации">
        <h2>Пример публикации</h2>
        <article className="template-page"><div className="template-byline"><span className="publication-mark"><FileText size={18} aria-hidden="true"/></span>
          <div><strong>{org?.name}</strong><small>{channelLabel(channels.find(row=>row.platform===platform))} · {scope || 'Общий шаблон площадки'}</small></div>
        </div><p>{renderTemplate(value,'Зимний учёт птиц','На маршруте у озера наблюдали снегирей.',scope || 'Новости','#наблюдения','Пресс-служба')}</p></article>
        <small className="template-version">{modified?'Предпросмотр ваших изменений.':version}</small>
      </section>
    </form>}</section>
  </main>
}
