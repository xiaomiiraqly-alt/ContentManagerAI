import {useState} from 'react'
import {api} from './Access'
import {LayoutHistory,useCatalog} from './EditorialCatalog'
import {channelLabel} from './calendar'
import {defaultTemplate,renderTemplate,templateKey} from './editor-data'

const baseTemplate={layout:defaultTemplate,tag:'',revision:0}

export function TemplateLibrary({workspace,organization,onSaved}){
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
  return <main className="shell page"><div className="page-heading"><h1>Шаблоны публикаций</h1></div>
    <section className="analysis-panel"><div className="flex flex-wrap gap-3">
      {organization==='all' && <label className="analysis-control">Организация шаблона<select value={orgId} onChange={e=>setChosenOrg(e.target.value)}>
        {workspace.organizations.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label className="analysis-control">Площадка шаблона<select value={platform||''} onChange={e=>setChosenPlatform(e.target.value)}>
        {channels.map(row=><option key={row.id} value={row.platform}>{channelLabel(row)}</option>)}</select></label>
      <label className="analysis-control">Рубрика шаблона<select value={scope} onChange={e=>setChosenScope(e.target.value)}>
        <option value="">Общий шаблон площадки</option>{scopes.map(item=><option key={item}>{item}</option>)}</select></label>
    </div>
    {!platform?<p>У организации пока нет каналов.</p>:<form className="fields mt-4" onSubmit={save}>
      <p className="wide">{stored?'Сохранённая версия '+stored.revision:fallback===local[scope]||fallback===local['']?'Применяется локальный шаблон редактора.':scope && fallback!==baseTemplate?'Применяется общий шаблон площадки.':'Применяется стандартный шаблон.'}</p>
      <label className="wide">Макет публикации<textarea value={value.layout} onChange={e=>update({layout:e.target.value})} readOnly={!editable} disabled={saving===key} maxLength={12000} required rows={7}/></label>
      <p className="wide">Доступные поля: {'{заголовок}, {текст}, {тег}, {хештеги}, {подпись}'}. Поле {'{текст}'} обязательно.</p>
      <label>Фиксированный тег<input value={value.tag} readOnly={!editable} disabled={saving===key} maxLength={180} onChange={e=>update({tag:e.target.value})}/></label>
      <section className="wide template-example" aria-label="Пример публикации">
        <h2>Пример публикации</h2>
        <small>{org?.name} · {channelLabel(channels.find(row=>row.platform===platform))} · {scope || 'Общий шаблон площадки'}</small>
        <p>{renderTemplate(value,'Зимний учёт птиц','На маршруте у озера наблюдали снегирей.',scope || 'Новости','#наблюдения','Пресс-служба')}</p>
      </section>
      {editable?<button className="primary" disabled={Boolean(saving)||Boolean(notice?.server)}>Сохранить шаблон</button>:<p>Редактирование доступно администратору организации.</p>}
      {notice && <div className="wide" role={notice.error?'alert':'status'}>{notice.error||notice.text}
        {notice.server && <><pre className="whitespace-pre-wrap">{notice.server.layout}</pre><p>Тег на сервере: {notice.server.tag||'не задан'}</p>
          <div className="flex flex-wrap gap-2"><button type="button" className="secondary" onClick={()=>update({layout:notice.server.layout,tag:notice.server.tag,revision:notice.server.revision})}>Принять серверную версию</button>
            <button type="button" className="secondary" onClick={()=>update({revision:notice.server.revision})}>Продолжить с моим текстом</button></div></>}
      </div>}
    </form>}{platform && <LayoutHistory key={key} org={orgId} platform={platform} scope={scope} onSelect={editable?update:undefined}/>}
    {catalog && <details><summary>Стартовые текстовые схемы · {catalog.structures.length}</summary>{catalog.structures.map(s=><details key={s.title}><summary>{s.title}</summary><ol>{s.sections.map(f=><li key={f}>{f}</li>)}</ol></details>)}</details>}</section>
  </main>
}
