import {PublicationArchive} from './PublicationArchive'
import {CredentialVersions} from './CredentialVersions'
import {PersonalPassword,SecurityJournal} from './AccountAccess'
import {Staff} from './Staff'
import {channelLabel} from './calendar'
import {CatalogSettings} from './EditorialCatalog'
import {RubricCatalog} from './RubricCatalog'
import {ApiConnections} from './ApiConnections'
import {EditorPrompts} from './EditorPrompts'
import {AiRules} from './OrganizationAiRules'
import {SettingsForm} from './OrganizationDetailsForm'
import {ProcessWorkerControl} from './ProcessWorkerControl'

import {ProcessBatches} from './ProcessBatches'
import {AutonomousPlan} from './AutonomousPlan'
import {ProcessBuilder} from './ProcessBuilder'
import {FeedMonitor} from './FeedMonitor'
import {DeliveryControl} from './Delivery'
import React, { useEffect, useRef, useState } from 'react'
import {ArrowLeft,Building2,Check,ChevronRight,KeyRound,Layers2,Plus,Radio,Settings2} from 'lucide-react'
import { platforms } from './calendar'
import { api } from './Access'
import { AiChannelRoutes, FreeAiProviders } from './FreeAiProviders'
import './settings.css'

function AiHistory({org}) {
  const [budget,setBudget]=useState(null)
  const [entries,setEntries]=useState(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const actions={'process-step':'Этап производственного сценария','feed-topics':'Темы по источнику',review:'Независимая рецензия',revise:'Правка фрагмента',generate:'Генерация текста',adapt:'Адаптация',hashtags:'Подбор хештегов'}
  async function load() {
    setLoading(true)
    try {
      const prefix='/organizations/'+org.id
      const [history,summary]=await Promise.all([api(prefix+'/ai-operations'),api(prefix+'/ai-budget')])
      setEntries(history)
      setBudget(summary)
      setError('')
    }
    catch(problem) {setEntries(null);setBudget(null);setError(problem.message)}
    finally {setLoading(false)}
  }
  return <details onToggle={event=>{if(event.currentTarget.open) load()}}>
    <summary>Журнал ИИ</summary>
    {budget && <section aria-label="Бюджет ИИ за текущий месяц" className="my-3">
      <h3>Токены за текущий месяц</h3>
      <form className="fields" key={budget.revision} onSubmit={async event=>{
        event.preventDefault()
        const value=new FormData(event.currentTarget).get('limit')
        setLoading(true)
        try {
          await api('/organizations/'+org.id+'/ai-budget','PUT',{limit:value===''?null:Number(value),revision:budget.revision})
          await load()
        } catch(problem) {setError(problem.message);setLoading(false)}
      }}>
        <label>Месячный лимит организации<input type="number" min="0" max="9007199254740991" step="1" name="limit" defaultValue={budget.override ?? ''} placeholder="Использовать настройку сервера"/></label>
        <button className="secondary" disabled={loading}>Сохранить лимит</button>
      </form>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[['Лимит',budget.limit],['Подтверждённый расход',budget.spent],['В резерве',budget.reserved],['Доступно',budget.available]].map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd className="font-semibold">{value===null?'Без лимита':value.toLocaleString('ru-RU')}</dd></div>)}
      </dl>
    </section>}
    <button type="button" className="secondary" disabled={loading} onClick={load}>Обновить журнал</button>
    <p role="status">{error || (loading?'Загрузка…':entries?.length===0?'Обращений пока нет':'')}</p>
    <ul className="max-h-72 overflow-auto">{entries?.map(row=><li key={row.id} className="py-2">
      <strong>{actions[row.action]}</strong> · {new Date(row.started_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК
      <div>{row.response_status===200?'Готово':row.response_status===503?'Модель недоступна':row.finished_at?'Ошибка':'Результат ожидается'}
        {row.prompt_revision!=null && (row.prompt_revision?' · Промт v'+row.prompt_revision:' · Встроенный промт')}{row.rules_revision && ' · Правила v'+row.rules_revision}{row.model && ' · '+row.model} · {row.tokens==null?'Расход неизвестен':row.tokens+' токенов'}</div>
    </li>)}</ul>
  </details>
}

function AddChannel({org,channels,onSaved}) {
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const options=Object.keys(platforms)
  const [address,setAddress]=useState(()=>crypto.randomUUID())
  const [created,setCreated]=useState(null)
  if(!options.length) return null
  async function submit(event) {
    event.preventDefault()
    const values=new FormData(event.currentTarget),platform=values.get('platform'),displayName=String(values.get('displayName')||'').trim()
    const additional=channels.some(c=>c.org_id===org.id&&c.platform===platform)
    setCreated(null)
    if(additional&&!displayName){setMessage('Введите отдельное название нового канала.');return}
    setBusy(true);setMessage('')
    try {
      const result=await api('/organizations/'+org.id+'/channels','POST',{platform,...(additional?{address}:{}),...(displayName?{displayName}:{})})
      setAddress(crypto.randomUUID())
      onSaved('channels',result)
      setCreated(result.id)
      setMessage('Добавлена площадка '+platforms[platform])
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  return <form onSubmit={submit} className="fields">
    <label>Дополнительная площадка<select name="platform" aria-label="Дополнительная площадка">{options.map(key=><option value={key} key={key}>{platforms[key]}</option>)}</select></label>
    <label>Название нового канала<input name="displayName" maxLength={180}/></label><button className="primary" disabled={busy}>{busy?'Добавление…':'Добавить площадку'}</button>
    {message && <p role={created?'status':'alert'}>{message}</p>}{created && <a href={'#settings/channel/'+encodeURIComponent(created)}>Открыть настройки канала</a>}
  </form>
}

function ChannelSetup({workspace,selected,onSaved}) {
  const steps=workspace.organizations
    .filter(org=>org.role==='admin' && (selected==='all' || org.id===selected))
    .flatMap(org=>['vk','telegram','max'].map(platform=>({
      org,channel:workspace.channels.find(item=>item.org_id===org.id && item.platform===platform)
    }))).filter(step=>step.channel)
  if(!steps.length) return <p role="status">Доступных каналов для настройки нет.</p>
  const remaining=steps.filter(step=>step.channel.revision===1)
  const completed=steps.length-remaining.length
  const next=remaining[0]
  return <section className="analysis-panel channel-setup" aria-label="Первичная настройка каналов">
    <div className="channel-progress"><p role="status">Настроено каналов {completed} из {steps.length}</p>
      <progress value={completed} max={steps.length} aria-label="Готовность каналов"/></div>
    {next && <div>
      <h3>Шаг {completed+1} из {steps.length} · {next.org.name} · {channelLabel(next.channel)}</h3>
      <p>Для ручного размещения ссылку и идентификатор можно оставить пустыми.</p>
      <SettingsForm key={next.channel.id} organization={next.org} channel={next.channel} onSaved={onSaved}/>
    </div>}
  </section>
}

function AddOrganization({sourceOrg,onCreated}){
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function submit(event){
    event.preventDefault()
    const form=event.currentTarget,fields=new FormData(form)
    const chosen=fields.getAll('platform')
    if(!chosen.length){setError('Выберите хотя бы одну площадку.');return}
    setBusy(true);setError('')
    try{
      const data=await api('/organizations','POST',{id,name:fields.get('name'),platforms:chosen,sourceOrg})
      form.reset();setId(crypto.randomUUID())
      onCreated(data)
    }catch(failure){setError(failure.message)}finally{setBusy(false)}
  }
  return <form className="fields" onSubmit={submit}><fieldset disabled={busy} className="wide grid gap-2">
      <label>Название новой организации<input name="name" required maxLength={180}/></label>
      <fieldset><legend>Площадки организации</legend>{Object.entries(platforms).map(([key,name])=>
        <label className="channel-choice" key={key}><input name="platform" type="checkbox" value={key}
          defaultChecked={['vk','telegram','max'].includes(key)}/>{name}</label>)}</fieldset>
      {error && <p role="alert">{error}</p>}
      <button className="primary">Создать организацию</button>
    </fieldset></form>
}

const sectionNames={
  ai:'Настройки ИИ по каналам',rubrics:'Рубрики',staff:'Сотрудники и роли',security:'Журнал безопасности',processes:'Производственные сценарии',
  batches:'Пакетная подготовка',planning:'Автономное планирование',monitoring:'Мониторинг источников',
  archives:'Архив публикаций', catalog:'Оформление публикаций'
}

function OrganizationTools({name,org,workspace,onSaved,onReuse}) {
  switch(name){
    case 'catalog': return <CatalogSettings org={org} isWorkspaceOwner={workspace.isWorkspaceOwner} channels={workspace.channels} rubrics={workspace.rubrics}/>
    case 'archives': return <PublicationArchive org={org} channels={workspace.channels} onReuse={onReuse}/>
    case 'processes': return <ProcessBuilder organization={org}/>
    case 'batches': return <ProcessBatches organization={org} onDraft={onReuse}/>
    case 'planning': return <AutonomousPlan organization={org} onChanged={()=>onReuse()}/>
    case 'monitoring': return <FeedMonitor organization={org} onAccepted={onReuse}/>
    case 'ai': return <><AiChannelRoutes organization={org} canManageCatalog={workspace.canManageAiCatalog}/><EditorPrompts organization={org.id}/><AiRules org={org}/><AiHistory org={org}/></>
    case 'rubrics': return <RubricCatalog org={org} rubrics={workspace.rubrics} onSaved={onSaved}/>
    case 'security': return <SecurityJournal org={org.id}/>
    case 'staff': return <Staff organization={org}/>
    default: return null
  }
}

const adminSections=new Set(['rubrics','staff','catalog'])
const ownerSections=new Set(['ai','security'])
function canOpenSection(org,name){
  if(ownerSections.has(name))return org.isOwner===true
  return !adminSections.has(name)||org.role==='admin'
}
const toolGroups=[
  ['Публикации',['archives','rubrics','catalog','monitoring']],
  ['Автоматизация',['processes','batches','planning']],
  ['Сотрудники и настройки',['staff','ai','security']]
]

function SettingsSection({organizations,name,initialId,workspace,onSaved,onReuse}) {
  const [recent,setRecent]=useState(()=>[initialId||organizations[0]?.id].filter(Boolean))
  const org=organizations.find(item=>item.id===recent[0]) || organizations[0]
  const catalog=name==='archives'||name==='rubrics'
  const showPicker=organizations.length>1 && !(catalog && initialId)
  const content=useRef(new Map())
  useEffect(()=>{
    const details=content.current.get(org?.id)?.querySelector('.settings-tool-list > details:only-child')
    if(details)details.open=true
  },[org?.id,name])
  return <main className="shell page settings-page settings-focused" data-workspace-target={name}>
    <Back href={initialId && org?orgUrl(org.id):'#settings'}>{initialId && org?org.name:'Настройки'}</Back>
    <header className="page-heading"><h1>{sectionNames[name]}</h1></header>
    {showPicker && <section className="settings-picker" aria-label="Выбор организации">
      <div>{organizations.map(item=><button type="button" key={item.id} aria-pressed={item.id===org?.id}
        onClick={()=>setRecent(items=>[item.id,...items.filter(id=>id!==item.id)])}>
        {item.id===org?.id && <Check size={14} aria-hidden="true"/>}{item.name}</button>)}</div>
    </section>}
    {organizations.filter(item=>item.id===org?.id || recent.includes(item.id)).map(item=>
      <section key={item.id} hidden={item.id!==org?.id} className="settings-org settings-tool-page" aria-label={item.name}
        ref={node=>{if(node)content.current.set(item.id,node);else content.current.delete(item.id)}}>
      {!showPicker && !initialId && <header className="settings-org-header"><Building2 size={19} aria-hidden="true"/><h2>{item.name}</h2></header>}
      <div className="settings-tool-list" data-workspace-target={name}>
        <OrganizationTools name={name} org={item} workspace={workspace} onSaved={onSaved} onReuse={onReuse}/>
      </div>
    </section>)}
    {!org && <p role="status">Для выбранной организации раздел «{sectionNames[name]}» недоступен.</p>}
  </main>
}

function orgUrl(id){ return '#settings/organization/'+encodeURIComponent(id) }
function Back({href,children}){
  return <a className="settings-back" href={href}><ArrowLeft size={16} aria-hidden="true"/>{children}</a>
}
function TaskLink({href,children,description,icon:Icon}){
  return <a className="setting-task" href={href}>
    {Icon && <span className="setting-task-icon"><Icon size={19} aria-hidden="true"/></span>}
    <span><strong>{children}</strong>{description && <small>{description}</small>}</span>
    <ChevronRight size={16} aria-hidden="true"/>
  </a>
}
function TaskPage({title,back='#settings',backLabel='Настройки',children,context}){
  return <main className="shell page settings-page task-page">
    <Back href={back}>{backLabel}</Back><header className="page-heading"><h1>{title}</h1>{context && <p>{context}</p>}</header>
    {children}
  </main>
}
function OrganizationList({organizations,channels,canAdd}){
  return <section className="setting-group" aria-label="Организации и каналы">
    <div className="setting-group-heading"><h2>Организации и каналы</h2>{canAdd && <a className="setting-add" href="#settings/create"><Plus aria-hidden="true" size={16}/>Добавить организацию</a>}</div>
    <div className="setting-rows">{organizations.map(org=>{
      const names=channels.filter(channel=>channel.org_id===org.id).map(channelLabel)
      return <TaskLink key={org.id} href={orgUrl(org.id)} description={names.join(' · ')||'Каналы пока не добавлены'} icon={Building2}>{org.name}</TaskLink>
    })}</div>
  </section>
}

function AccountPage({logout}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function endSession(){
    if(busy)return
    setBusy(true);setError('')
    try{await logout()}catch(problem){setError(problem instanceof TypeError?'Не удалось завершить сеанс. Проверьте соединение и повторите выход.':problem.message)}
    finally{setBusy(false)}
  }
  return <TaskPage title="Учётная запись">
    <section className="setting-form account-section"><h2>Смена пароля</h2><PersonalPassword logout={logout}/></section>
    <section className="account-section account-session"><h2>Текущий сеанс</h2>
      <button className="secondary" type="button" disabled={busy} aria-busy={busy||undefined} onClick={endSession}>{busy?'Завершаем сеанс…':'Выйти'}</button>
      {error && <p role="alert">{error}</p>}
    </section>
  </TaskPage>
}

export default function OrganizationSettings({workspace,selected,targetSection='',onSaved,onReuse,onCreated,logout}) {
  const [page,idPart]=targetSection.split('/')
  const id=idPart && (()=>{try{return decodeURIComponent(idPart)}catch{return ''}})()
  const organizations=id && (Object.hasOwn(sectionNames,page)||['organization','name','add-channel','channel'].includes(page))
    ?workspace.organizations:workspace.organizations.filter(org=>selected==='all'||org.id===selected)
  const canAdd=organizations.some(org=>org.role==='admin')
  const owner=organizations.some(org=>org.isOwner)
  const globalOwner=workspace.isWorkspaceOwner
  const canManageCatalog=workspace.canManageAiCatalog
  const channel=page==='channel'?workspace.channels.find(item=>item.id===id):null
  const org=organizations.find(item=>item.id===(channel?channel.org_id:id))
  if(page==='create')return <TaskPage title="Новая организация">
    {canAdd?<div className="setting-form"><AddOrganization sourceOrg={organizations.find(org=>org.id===selected && org.role==='admin')?.id} onCreated={data=>{onCreated(data);location.hash=orgUrl(data.organization.id)}}/></div>:
    <p role="status">Создавать организации может администратор.</p>}
  </TaskPage>
  if(page==='channels')return <TaskPage title="Первичная настройка каналов"><ChannelSetup workspace={workspace} selected={selected} onSaved={onSaved}/></TaskPage>
  if(['organization','name','add-channel','channel'].includes(page)){
    if(!org)return <TaskPage title="Организация недоступна"><p role="status">Откройте доступную организацию в настройках.</p></TaskPage>
    const home=orgUrl(org.id),scoped=encodeURIComponent(org.id),channels=workspace.channels.filter(item=>item.org_id===org.id)
    if(page==='name'||page==='channel'||page==='add-channel')return <TaskPage title={page==='name'?'Название организации':page==='channel'?channelLabel(channel):'Добавить канал'}
      context={org.name} back={home} backLabel={org.name}>
      <section key={id} className="setting-form" aria-label={org.name}>
        {page==='add-channel'?(org.role==='admin'?<AddChannel org={org} channels={channels} onSaved={onSaved}/>:<p>Добавлять каналы может администратор.</p>):
          <SettingsForm organization={org} channel={channel} onSaved={onSaved}/>}
      </section></TaskPage>
    return <TaskPage title={org.name} back="#settings/organizations" backLabel="Организации">
      <section aria-label={org.name} className="setting-stack">
        <section className="setting-group"><div className="setting-group-heading"><h2>Каналы</h2>
          {org.role==='admin' && <a className="setting-add" href={'#settings/add-channel/'+scoped}><Plus size={16} aria-hidden="true"/>Добавить канал</a>}</div>
          <div className="setting-rows">{channels.map(item=><TaskLink key={item.id} icon={Radio} href={'#settings/channel/'+encodeURIComponent(item.id)} description={item.url||(item.display_name?platforms[item.platform]:'')}>{channelLabel(item)}</TaskLink>)}</div>
          {!channels.length && <p>У этой организации пока нет каналов.</p>}
        </section>
        <section className="setting-group"><h2>Параметры организации</h2><div className="setting-rows">
          <TaskLink href={'#settings/name/'+scoped}>Название организации</TaskLink>
          {toolGroups.flatMap(([,names])=>names).filter(name=>canOpenSection(org,name)).map(name=>
            <TaskLink key={name} href={'#settings/'+name+'/'+scoped}>{sectionNames[name]}</TaskLink>)}
        </div></section>
      </section>
    </TaskPage>
  }
  if(Object.hasOwn(sectionNames,page)){
    const eligible=organizations.filter(item=>canOpenSection(item,page))
    if(id && !eligible.some(item=>item.id===id))return <TaskPage title={sectionNames[page]}><p role="status">Этот раздел недоступен для выбранной организации.</p></TaskPage>
    return <SettingsSection key={targetSection} organizations={eligible} name={page} initialId={id}
      workspace={workspace} onSaved={onSaved} onReuse={onReuse}/>
  }
  if((['connections','workers','delivery'].includes(page) && !globalOwner) || (page==='ai-models' && !canManageCatalog))
    return <TaskPage title="Доступ ограничен"><p role="status">Этот раздел доступен владельцу рабочего пространства.</p></TaskPage>
  if(page==='connections')return <TaskPage title="API и подключения"><ApiConnections/>
    {organizations[0] && <CredentialVersions org={organizations[0].id}/>}</TaskPage>
  if(page==='ai-models')return <TaskPage title="Общий каталог моделей ИИ">
    <section className="settings-global">
      <a href="#settings/ai">Назначить модели каналам</a><FreeAiProviders/>
    </section>
  </TaskPage>
  if(page==='delivery')return <TaskPage title="Управление доставкой"><DeliveryControl/></TaskPage>
  if(page==='workers')return <TaskPage title="Фоновые процессы"><ProcessWorkerControl/></TaskPage>
  if(page==='account')return logout?<AccountPage logout={logout}/>:<TaskPage title="Учётная запись"/>
  if(page==='organizations')return <TaskPage title="Организации"><OrganizationList organizations={organizations} channels={workspace.channels} canAdd={canAdd}/></TaskPage>
  return <main className="shell page settings-page settings-index">
    <header className="page-heading"><h1>Настройки</h1></header>
    <OrganizationList organizations={organizations} channels={workspace.channels} canAdd={canAdd}/>
    <div className="settings-task-columns">
      <section className="setting-group"><h2><Layers2 size={18} aria-hidden="true"/>Публикации</h2><div className="setting-rows">
        <TaskLink href="#settings/channels">Первичная настройка каналов</TaskLink>
        {toolGroups[0][1].filter(name=>organizations.some(org=>canOpenSection(org,name))).map(name=><TaskLink key={name} href={'#settings/'+name}>{sectionNames[name]}</TaskLink>)}
      </div></section>
      <section className="setting-group"><h2><Settings2 size={18} aria-hidden="true"/>Рабочий процесс</h2><div className="setting-rows">
        {toolGroups[1][1].map(name=><TaskLink key={name} href={'#settings/'+name}>{sectionNames[name]}</TaskLink>)}
      </div></section>
      <section className="setting-group"><h2><KeyRound size={18} aria-hidden="true"/>Люди и доступ</h2><div className="setting-rows">
        {canAdd && <TaskLink href="#settings/staff" description="Приглашения, роли и доступ к организациям">Сотрудники и роли</TaskLink>}
        {logout && <TaskLink href="#settings/account">Учётная запись</TaskLink>}
      </div></section>
      {(owner||globalOwner) && <section className="setting-group"><h2><Settings2 size={18} aria-hidden="true"/>Настройки владельца</h2><div className="setting-rows">
        {globalOwner && <TaskLink href="#settings/connections" description="Ключи внешних сервисов, адреса и подключение Telegram">API и подключения</TaskLink>}
        {owner && <TaskLink href="#settings/ai">Настройки ИИ по каналам</TaskLink>}
        {canManageCatalog && <TaskLink href="#settings/ai-models">Общий каталог моделей ИИ</TaskLink>}
        {globalOwner && <><TaskLink href="#settings/delivery">Управление доставкой</TaskLink><TaskLink href="#settings/workers">Фоновые процессы</TaskLink></>}
        {owner && <TaskLink href="#settings/security">Журнал безопасности</TaskLink>}
      </div></section>}
    </div>
  </main>
}

