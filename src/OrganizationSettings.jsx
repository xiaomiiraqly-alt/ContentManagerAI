import {attachArchiveOriginals} from './archive-originals'
import {ArchiveOriginals} from './ArchiveOriginals'
import {uploadOriginal as uploadArchiveOriginal} from './original-upload'
import {CredentialVersions} from './CredentialVersions'
import {AccountAdministration,PersonalPassword,SecurityJournal} from './AccountAccess'
import {channelLabel} from './calendar'
import {SocialArchive} from './SocialArchive'
import {archiveFile} from './archive-formats'
import {ArchiveImports} from './ArchiveImports'
import {CatalogSettings} from './EditorialCatalog'
import {RubricCatalog} from './RubricCatalog'
import {ArchivePractice} from './ArchivePractice'
import {EditorPrompts,CorrectionRule,memoryKinds} from './EditorPrompts'
import {ProcessWorkerControl} from './ProcessWorkerControl'

import {ProcessBatches} from './ProcessBatches'
import {AutonomousPlan} from './AutonomousPlan'
import {ProcessBuilder} from './ProcessBuilder'
import {FeedMonitor} from './FeedMonitor'
import {taskLabels} from './editorial-tasks'
import {DeliveryControl} from './Delivery'
import { findStyleExamples } from './style-examples'
import React, { useEffect, useRef, useState } from 'react'
import {ArrowDown,ArrowLeft,Building2,Check,Plus,SlidersHorizontal} from 'lucide-react'
import { platforms } from './calendar'
import { api } from './Access'
import { FreeAiProviders } from './FreeAiProviders'
import './settings.css'

function SettingsForm({ organization, channel, onSaved }) {
  const [message,setMessage]=useState('')
  const [saving,setSaving]=useState(false)
  async function submit(event) {
    event.preventDefault()
    const fields=Object.fromEntries(new FormData(event.currentTarget))
    const entity=channel || organization
    setSaving(true)
    try {
      const result=await api((channel?'/channels/':'/organizations/')+entity.id,'PATCH',{...fields,revision:entity.revision})
      onSaved(channel?'channels':'organizations',result)
      setMessage('Сохранено')
    } catch(error) { setMessage(error.message) }
    finally { setSaving(false) }
  }
  return <form className="fields" onSubmit={submit}>
    <fieldset className="wide grid gap-2" disabled={organization.role!=='admin' || saving}>
      {channel ? <>
        <legend>{channelLabel(channel)}</legend>
        <label>Название канала<input name="display_name" maxLength={180} defaultValue={channel.display_name || ''}/></label>
        <label>Ссылка на канал<input name="url" type="url" defaultValue={channel.url || ''} placeholder="https://" /></label>
        <label>Внешний идентификатор<input name="external_id" defaultValue={channel.external_id || ''} maxLength={180} /></label>
        {organization.id==='ministry'&&['max','telegram','vk'].includes(channel.platform) &&
          <a target="_blank" rel="noreferrer" href="https://minecology.khogov.ru/kontakty/">Сверить адрес с официальным каталогом министерства</a>}
      </> : <label>Название организации<input name="name" defaultValue={organization.name} maxLength={240} required /></label>}
      {organization.role==='admin' && <button className="secondary" type="submit">{channel?'Сохранить канал':'Сохранить название'}</button>}
    </fieldset>
    <span role="status">{message}</span>
  </form>
}

function Staff({organization}) {
  const [members,setMembers]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const path='/organizations/'+organization.id+'/members'
  async function refresh() {
    try { setMembers(await api(path)); setMessage('') }
    catch(error) { setMessage(error.message) }
  }
  async function change(member,role) {
    if(role===null && !window.confirm('Отозвать доступ '+member.login+' к организации «'+organization.name+'»?')) return
    setBusy(true)
    try { await api(path+'/'+member.id,'PATCH',{previous:member.role,role}); await refresh() }
    catch(error) { setMessage(error.message) }
    finally { setBusy(false) }
  }
  return <><MemberForm organization={organization} onSaved={()=>members && refresh()}/>
    <button className="secondary" onClick={refresh}>{members?'Обновить список сотрудников':'Показать сотрудников'}</button>
    {members?.map(member=><div key={member.id} className="flex flex-wrap items-center gap-2 py-2">
      <strong>{member.login}</strong>{member.role==='admin'?'Администратор':<>
        <select aria-label={'Роль '+member.login} disabled={busy} value={member.role} onChange={event=>change(member,event.target.value)}>
          <option value="editor">Редактор</option><option value="approver">Согласующий</option>
        </select>
        <button disabled={busy} onClick={()=>change(member,null)}>Отозвать доступ {member.login}</button>
      </>}</div>)}
    <span role="status">{message}</span></>
}

function MemberForm({organization,onSaved}) {
  const [existing,setExisting]=useState(false)
  const [message,setMessage]=useState('')
  const [saving,setSaving]=useState(false)
  async function submit(event) {
    event.preventDefault()
    const form=event.currentTarget
    setSaving(true)
    try {
      const member=await api('/organizations/'+organization.id+'/members'+(existing?'/assign':''),'POST',Object.fromEntries(new FormData(form)))
      form.reset()
      onSaved()
      setMessage((existing?'Предоставлен доступ пользователю ':'Создана учётная запись ')+member.login)
    } catch(error) { setMessage(error.message) }
    finally { setSaving(false) }
  }
  return <details><summary>Добавить сотрудника</summary>
    <form className="fields" onSubmit={submit}><fieldset disabled={saving} className="wide grid gap-2">
      <label>Учётная запись<select aria-label="Учётная запись" value={existing?'existing':'new'} onChange={event=>{setExisting(event.target.value==='existing');setMessage('')}}><option value="new">Новая</option><option value="existing">Существующая</option></select></label>
      <label>Логин сотрудника<input name="login" required maxLength={120} autoComplete="off"/></label>
      {!existing && <label>Пароль сотрудника<input type="password" name="password" required minLength={12} maxLength={256} autoComplete="new-password"/></label>}
      <label>Роль<select aria-label="Роль" name="role"><option value="editor">Редактор</option><option value="approver">Согласующий</option></select></label>
      <button className="secondary">{existing?'Предоставить доступ':'Создать учётную запись'}</button>
    </fieldset><span role="status">{message}</span></form></details>
}

function StyleProposals({org,source,original}) {
  const [examples,setExamples]=useState(null)
  const [rows,setRows]=useState(null)
  const [text,setText]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const path='/organizations/'+org.id+'/archive/'+source+'/style'
  async function run(action) {
    setBusy(true)
    try {
      if(action) await action()
      setRows(await api(path))
      setError('')
    } catch(problem) {setError(problem.message)}
    finally {setBusy(false)}
  }
  return <details onToggle={event=>{if(event.currentTarget.open && rows===null) run()}}>
    <summary>Предложения по стилю</summary>
    <button className="secondary" type="button" onClick={()=>setExamples(findStyleExamples(original))}>Найти приёмы в тексте</button>
    {examples?.length===0 && <p>Явных признаков вопроса, списка, призыва или строки хештегов не найдено. Можно предложить свой приём.</p>}
    {examples?.map(example=><div className="my-2" key={example.rule}>
      <strong>{example.rule}</strong><blockquote className="whitespace-pre-wrap border-l-2 pl-2">{example.quote}</blockquote>
      <button className="secondary" type="button" disabled={busy || Boolean(text.trim())} onClick={()=>setText(example.rule)}>Взять за основу</button>
    </div>)}
    <form onSubmit={event=>{event.preventDefault();run(async()=>{await api(path,'POST',{text});setText('')})}}>
      <label>Какой приём стоит повторить?<textarea value={text} maxLength={1000} required disabled={busy}
        onChange={event=>setText(event.target.value)} /></label>
      <button className="secondary" disabled={busy || !text.trim()}>Предложить правило</button>
    </form>
    {rows?.map(row=><div key={row.id}><p>{row.rule_text}</p>
      {row.decision ? <small>{row.decision==='approved'?'Принято · версия '+row.rule_revision:'Отклонено'}</small>
        : org.role==='admin' ? ['approved','rejected'].map(decision=><button key={decision} className="secondary" disabled={busy}
          onClick={()=>run(()=>api(path+'/'+row.id,'POST',{decision}))}>{decision==='approved'?'Принять правило':'Отклонить'}</button>)
        : <small>Ожидает решения</small>}
    </div>)}
    <span role="status">{error}</span>
  </details>
}

function ChannelStyleProfile({org,channels}) {
  const [profile,setProfile]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function analyze(event) {
    event.preventDefault()
    const channel=new FormData(event.currentTarget).get('channel')
    setBusy(true);setError('');setProfile(null)
    try {setProfile(await api('/organizations/'+org.id+'/archive-profile/'+encodeURIComponent(channel)))}
    catch(problem) {setError(problem.message)}
    finally {setBusy(false)}
  }
  return <details><summary>Профиль стиля канала</summary><ArchivePractice org={org}/>
    <form onSubmit={analyze}><label>Канал для анализа<select name="channel" disabled={busy} onChange={()=>{setProfile(null);setError('')}}>
      {channels.filter(channel=>channel.org_id===org.id).map(channel=><option key={channel.id} value={channel.id}>{channelLabel(channel)}</option>)}
    </select></label>
    <button className="secondary" disabled={busy}>{busy?'Анализ…':'Проанализировать последние 100 публикаций'}</button></form>
    {error && <p role="alert">{error}</p>}
    {profile && <div><p>Публикаций в выборке: {profile.sample}.</p>
      {profile.sample>0 && !profile.groups.length && <p>В этой выборке распознаваемые приёмы не встретились.</p>}
      {profile.groups.map(group=><details key={group.rule}><summary>{group.rule} · {group.count} из {profile.sample}</summary>
        {group.examples.map(item=><blockquote key={item.externalId} className="my-2 whitespace-pre-wrap border-l-2 pl-2">
          {item.quote} <a href={item.url} target="_blank" rel="noreferrer">Публикация {item.externalId}</a>
        </blockquote>)}</details>)}
    </div>}
  </details>
}

function ArchiveReuse({org,row,onReuse}){
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  async function submit(event){
    event.preventDefault()
    const input=Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    try{
      const result=await api('/organizations/'+org.id+'/archive/'+row.id+'/reuse','POST',input)
      await onReuse(result.id)
      setMessage(result.created?'Черновик добавлен в календарь':'Материал на эту дату уже создавался')
    }catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  return <details><summary>Переработать для новой публикации</summary>
    <p>Исходная публикация · {org.name} · {platforms[row.platform] || row.platform} · {row.external_id}</p>
    <form className="fields" onSubmit={submit}><label>Заголовок нового материала<input name="title" defaultValue={row.original_text.split('\n')[0].slice(0,180)} required maxLength={180}/></label>
      <label>Новая дата публикации<input type="date" name="date" required/></label>
      <button className="secondary" disabled={busy}>Создать черновик из архива</button></form>
    <p role="status">{message}</p></details>
}

function PublicationArchive({org,channels,onReuse}) {
  const [rows,setRows]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [importOpen,setImportOpen]=useState(false),[submitted,setSubmitted]=useState(0)
  const importAttempt=useRef(null)
  const path='/organizations/'+org.id+'/archive'
  const [query,setQuery]=useState('')
  const [applied,setApplied]=useState('')
  const [more,setMore]=useState(false)
  const [loading,setLoading]=useState(false)
  const sequence=useRef(0)
  const [month,setMonth]=useState('')
  async function load(term=applied,append=false,season=month) {
    const current=++sequence.current
    const params=new URLSearchParams({q:term})
    if(season) params.set('month',season)
    if(append) params.set('after',rows[rows.length-1].id)
    setLoading(true)
    try {
      const page=await api(path+'?'+params)
      if(current!==sequence.current) return
      setRows(previous=>append?[...previous,...page]:page)
      setApplied(term)
      setMonth(season)
      setMore(page.length===50)
    } catch(error) {if(current===sequence.current) setMessage(error.message)}
    finally {if(current===sequence.current) setLoading(false)}
  }
  async function submit(event) {
    event.preventDefault()
    const form=event.currentTarget
    const input=Object.fromEntries(new FormData(form))
    setBusy(true)
    try {
      input.publishedAt=new Date(input.publishedAt+':00+03:00').toISOString()
      const result=await api(path,'POST',input)
      if(result.added) form.reset()
      setMessage(result.added?'Публикация добавлена в архив':'Этот материал уже есть в архиве канала')
      await load()
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  async function importFile(event) {
    event.preventDefault()
    const form=event.currentTarget
    const fields=new FormData(form)
    const file=fields.get('archive')
    setBusy(true)
    try {
      if(file.size>30*1024*1024) throw new Error('Файл должен быть не больше 30 МБ')
      const items=archiveFile(file.name,await file.text(),channels.find(c=>c.id===fields.get('channel')))
      if(!Array.isArray(items) || !items.length || items.length>10000) throw new Error('В файле должен быть массив от 1 до 10 000 публикаций.')
      await attachArchiveOriginals(items,form.elements.namedItem('mediaDirectory').files,org.id,uploadArchiveOriginal,setMessage)
      const channel=fields.get('channel')
      if(items.length>500 || file.size>1024*1024){
        if(importAttempt.current?.channel!==channel)importAttempt.current={channel,id:crypto.randomUUID()}
        await api(path+'/import-jobs','POST',{id:importAttempt.current.id,channel,fileName:file.name,items})
        setSubmitted(value=>value+1)
        setMessage('Файл принят в очередь импорта.')
      }else{
        const result=await api(path+'/import','POST',{channel,items})
        setMessage('Добавлено: '+result.added+'. Уже в архиве: '+result.duplicates+'.')
      }
      importAttempt.current=null
      form.elements.namedItem('archive').value=''
      await load()
    } catch(error) {setMessage(error instanceof SyntaxError?'Не удалось прочитать JSON-файл':error.message)}
    finally {setBusy(false)}
  }
  return <details onToggle={event=>{if(event.currentTarget.open && rows===null) load()}}>
    <summary>Архив публикаций</summary>
    <ChannelStyleProfile org={org} channels={channels}/>
    {['editor','approver','admin'].includes(org.role) && <>
    <form className="fields" onSubmit={submit}><fieldset disabled={busy} className="wide grid gap-2">
      <label>Канал архива<select name="channel" required>{channels.filter(c=>c.org_id===org.id).map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select></label>
      <label>Идентификатор публикации<input name="externalId" required maxLength={250}/></label>
      <label>Ссылка на публикацию<input name="url" type="url" required maxLength={2048}/></label>
      <label>Дата публикации по Москве<input name="publishedAt" type="datetime-local" required/></label>
      <label>Исходный текст<textarea name="text" required rows={4} maxLength={50000}/></label>
      <button className="secondary">Добавить в архив</button>
    </fieldset></form>
    <SocialArchive channels={channels.filter(c=>c.org_id===org.id)} path={path} onSaved={()=>load()}/>
    <details onToggle={event=>{if(event.target===event.currentTarget)setImportOpen(event.currentTarget.open)}}><summary>Импортировать архив из файла</summary>
      <p>До 10 000 записей, 30 МБ. CSV/TSV: колонки externalId, publishedAt, url, text. TXT: ID, дата ISO, URL и текст на отдельных строках, между записями строка ---. HTML: article[data-id] с time[datetime], ссылкой и элементом [data-text]. Для JSON используйте массив объектов</p>
      <p>Для Telegram выберите JSON-выгрузку одного канала из Telegram Desktop. Bot API не предоставляет историю канала. Для вложений выберите также папку выгрузки. Она сопоставляется по путям к файлам, в том числе в сообщениях без подписи.</p>
      <pre className="overflow-auto">{JSON.stringify({externalId:'123',url:'https://example.org/post/123',text:'Исходный текст',publishedAt:'2026-12-01T10:00:00+03:00'},null,2)}</pre>
      <form className="fields" onSubmit={importFile}><fieldset disabled={busy} className="wide grid gap-2">
        <label>Канал импорта<select name="channel" required>{channels.filter(c=>c.org_id===org.id).map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select></label>
        <label>Файл архива<input type="file" name="archive" accept=".json,.csv,.tsv,.html,.htm,.txt" onChange={()=>{importAttempt.current=null}} required/></label>
        <label>Папка оригиналов Telegram Desktop (необязательно)<input type="file" name="mediaDirectory" webkitdirectory="" multiple/></label>
        <button className="secondary">Импортировать публикации</button>
      </fieldset></form>
      {importOpen && <ArchiveImports path={path+'/import-jobs'} submitted={submitted} onArchiveChanged={()=>load()}/>}
    </details>
    </>}
    <p role="status">{message}</p>
    <form className="fields" onSubmit={event=>{event.preventDefault();load(query.trim())}}>
      <label>Месяц исходной публикации<select value={month} onChange={event=>load(applied,false,event.target.value)}>
        <option value="">Любой месяц</option>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>
          {new Intl.DateTimeFormat('ru',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2000,i,1)))}</option>)}</select></label>
      <label>Найти в архиве<input type="search" value={query} maxLength={250} placeholder="Фраза, ссылка или идентификатор"
        onChange={event=>setQuery(event.target.value)} /></label>
      <button className="secondary" disabled={loading}>Найти</button>
      {applied && <button className="secondary" type="button" onClick={()=>{setQuery('');load('')}}>Сбросить поиск</button>}
    </form>
    {rows?.length===0 && <p>{applied||month?'Совпадений в архиве нет.':'Архив организации пока пуст.'}</p>}
    {rows?.map(row=><details key={row.id}><summary>{platforms[row.platform]} · {new Date(row.published_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК · {row.external_id}</summary>
      <p className="whitespace-pre-wrap">{row.original_text}</p>
      {row.metadata?.rubric && <p>Рубрика: {row.metadata.rubric}</p>}
      {row.metadata?.hashtags?.length>0 && <p>{row.metadata.hashtags.join(' ')}</p>}
      {row.metadata?.media?.map(url=><a key={url} href={url} target="_blank" rel="noreferrer">Исходное вложение · {url}</a>)}
      {Object.entries(row.metadata?.statistics??{}).map(([key,n])=><p key={key}>{key}: {n}</p>)}{row.source_url && <a href={row.source_url} target="_blank" rel="noreferrer">Открыть оригинал</a>}
      {row.metadata?.attachments?.map((a,i)=><div key={i}>{a.kind} · {a.name??a.path??'Вложение'}</div>)}
      <ArchiveOriginals path={path+'/'+row.id+'/originals'} org={org.id} editable={['editor','admin','approver'].includes(org.role)}/>
      {['editor','approver','admin'].includes(org.role) && <ArchiveReuse org={org} row={row} onReuse={onReuse}/>}
      <StyleProposals org={org} source={row.id} original={row.original_text}/>
    </details>)}
    {more && <button className="secondary" disabled={loading} onClick={()=>load(applied,true)}>Показать более ранние публикации</button>}
  </details>
}

function ModelRoutes({org}) {
  const [rows,setRows]=useState(null)
  const [message,setMessage]=useState('')
  const path='/organizations/'+org.id+'/model-routes'
  async function load() {
    try {setRows(await api(path))} catch(error){setMessage(error.message)}
  }
  async function save(event,action) {
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    const model=fields.get('model'), fallback=fields.get('fallback') ?? ''
    try {
      const row=await api(path,'PUT',{action,model,fallback,revision:rows.find(item=>item.action===action)?.revision ?? 0})
      setRows(previous=>[...previous.filter(item=>item.action!==action),row])
      setMessage('Сохранено')
    } catch(error){setMessage(error.message)}
  }
  return <details onToggle={e=>{if(e.currentTarget.open && !rows) load()}}><summary>Локальные модели по операциям</summary>
    {rows && Object.entries({...taskLabels,'process-step':'Этап производственного сценария','feed-topics':'Темы по источнику',generate:'Генерация',adapt:'Адаптация',hashtags:'Хештеги',revise:'Правка фрагмента',review:'Рецензия'}).map(([action,label])=>
      <form className="fields" key={action} onSubmit={event=>save(event,action)}>
        <label>{label}<input name="model" defaultValue={rows.find(item=>item.action===action)?.model || ''} maxLength={200} placeholder="Модель сервера по умолчанию"/></label>
        {action!=='review' && <label>Резервная локальная модель<input name="fallback" defaultValue={rows.find(item=>item.action===action)?.fallback || ''} maxLength={200} placeholder="Резерв сервера по умолчанию"/></label>}
        <button className="secondary">Сохранить</button>
      </form>)}
    <p role="status">{message}</p></details>
}

function AiRules({org}) {
  const [revision,setRevision]=useState(null)
  const [text,setText]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const path='/organizations/'+org.id+'/ai-rules'
  const [history,setHistory]=useState(null)
  const [more,setMore]=useState(false)
  const [selected,setSelected]=useState(null)
  async function loadHistory(append=false) {
    setBusy(true)
    try {
      const cursor=append?'?before='+history[history.length-1].revision:''
      const rows=await api(path+'/history'+cursor)
      setHistory(append?[...history,...rows]:rows)
      setMore(rows.length===20)
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  async function edit(save) {
    setBusy(true)
    try {
      const row=save ? await api(path,'PUT',{revision,text}) : await api(path)
      setRevision(row.revision)
      setText(row.rule_text)
      setHistory(null);setSelected(null);setMore(false)
      setMessage(save?'Правила утверждены':'')
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  return <details onToggle={event=>{if(event.currentTarget.open && revision===null && !busy) edit(false)}}>
    <summary>Редакционные правила ИИ</summary>
    <label className="block">Правила организации<textarea className="block w-full" rows={4} maxLength={4000}
      disabled={busy || revision===null} value={text} onChange={event=>setText(event.target.value)} /></label>
    <button className="secondary" disabled={busy || revision===null} onClick={()=>edit(true)}>Утвердить правила</button>
    <button className="secondary" disabled={busy} onClick={()=>edit(false)}>Загрузить текущую версию</button>
    <button className="secondary" disabled={busy} onClick={()=>loadHistory()}>История правил</button>
    <CorrectionRule path={path} revision={revision} disabled={busy || revision===null} onSaved={row=>{
      setText(row.rule_text);setRevision(row.revision);setHistory(null);setSelected(null);setMessage('Редакционная правка утверждена')
    }}/>
    {history && <div>
      {history.length===0 ? <p>Утверждённых версий пока нет.</p> : <label>Утверждённая версия
        <select value={selected?.revision ?? ''} disabled={busy} onChange={event=>setSelected(history.find(row=>row.revision===Number(event.target.value)) ?? null)}>
          <option value="">Выберите версию</option>
          {history.map(row=><option key={row.revision} value={row.revision}>v{row.revision} · {row.login} · {new Date(row.approved_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</option>)}
        </select></label>}
      {more && <button className="secondary" disabled={busy} onClick={()=>loadHistory(true)}>Более ранние версии</button>}
      {selected && <div>{selected.correction && <><strong>{memoryKinds[selected.correction.category]||'Утверждённая правка'}</strong>{selected.correction.reason && <p>Основание · {selected.correction.reason}</p>}
        <p>Было · {selected.correction.before}</p><p>Стало · {selected.correction.after}</p><p>Правило · {selected.correction.rule}</p></>}
        <p className="whitespace-pre-wrap">{selected.rule_text || 'Правила пусты'}</p>
        <button className="secondary" disabled={busy} onClick={()=>{
          setText(selected.rule_text)
          setMessage('Текст версии '+selected.revision+' перенесён в редактор. Для применения утвердите правила.')
        }}>Использовать эту редакцию</button></div>}
    </div>}
    <p role="status">{message} {revision>0 && 'Версия '+revision}</p>
  </details>
}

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
  if(!options.length) return null
  async function submit(event) {
    event.preventDefault()
    const values=new FormData(event.currentTarget),platform=values.get('platform'),displayName=String(values.get('displayName')||'').trim()
    const additional=channels.some(c=>c.org_id===org.id&&c.platform===platform)
    if(additional&&!displayName){setMessage('Введите отдельное название нового канала.');return}
    setBusy(true)
    try {
      const result=await api('/organizations/'+org.id+'/channels','POST',{platform,...(additional?{address}:{}),...(displayName?{displayName}:{})})
      setAddress(crypto.randomUUID())
      onSaved('channels',result)
      setMessage('Добавлена площадка '+platforms[platform])
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  return <form onSubmit={submit} className="fields">
    <label>Дополнительная площадка<select name="platform" aria-label="Дополнительная площадка">{options.map(key=><option value={key} key={key}>{platforms[key]}</option>)}</select></label>
    <label>Название нового канала<input name="displayName" maxLength={180}/></label><button className="secondary" disabled={busy}>Добавить площадку</button><span role="status">{message}</span>
  </form>
}

function ChannelSetup({workspace,selected,onSaved}) {
  const [open,setOpen]=useState(false)
  const steps=workspace.organizations
    .filter(org=>org.role==='admin' && (selected==='all' || org.id===selected))
    .flatMap(org=>['vk','telegram','max'].map(platform=>({
      org,channel:workspace.channels.find(item=>item.org_id===org.id && item.platform===platform)
    }))).filter(step=>step.channel)
  if(!steps.length) return null
  const remaining=steps.filter(step=>step.channel.revision===1)
  const completed=steps.length-remaining.length
  const next=remaining[0]
  return <section className="analysis-panel channel-setup" aria-label="Первичная настройка каналов">
    <h2>Первичная настройка каналов</h2>
    <div className="channel-progress"><p role="status">Настроено каналов {completed} из {steps.length}</p>
      <progress value={completed} max={steps.length} aria-label="Готовность каналов"/></div>
    {next && <button className="secondary" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?'Свернуть мастер':completed?'Продолжить настройку':'Начать настройку'}
    </button>}
    {open && next && <div>
      <h3>Шаг {completed+1} из {steps.length} · {next.org.name} · {channelLabel(next.channel)}</h3>
      <p>Для ручного размещения ссылку и идентификатор можно оставить пустыми.</p>
      <SettingsForm key={next.channel.id} organization={next.org} channel={next.channel} onSaved={onSaved}/>
    </div>}
  </section>
}

function AddOrganization({onCreated}){
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function submit(event){
    event.preventDefault()
    const form=event.currentTarget,fields=new FormData(form)
    const chosen=fields.getAll('platform')
    if(!chosen.length){setError('Выберите хотя бы одну площадку.');return}
    setBusy(true);setError('')
    try{
      const data=await api('/organizations','POST',{id,name:fields.get('name'),platforms:chosen})
      form.reset();setId(crypto.randomUUID());form.closest('details').open=false
      onCreated(data)
    }catch(failure){setError(failure.message)}finally{setBusy(false)}
  }
  return <details className="settings-create"><summary><Plus size={16} aria-hidden="true"/>Добавить организацию</summary>
    <form className="fields" onSubmit={submit}><fieldset disabled={busy} className="wide grid gap-2">
      <label>Название новой организации<input name="name" required maxLength={180}/></label>
      <fieldset><legend>Площадки организации</legend>{Object.entries(platforms).map(([key,name])=>
        <label className="channel-choice" key={key}><input name="platform" type="checkbox" value={key}
          defaultChecked={['vk','telegram','max'].includes(key)}/>{name}</label>)}</fieldset>
      {error && <p role="alert">{error}</p>}
      <button className="primary">Создать организацию</button>
    </fieldset></form></details>
}

const sectionNames={
  ai:'Настройки ИИ',rubrics:'Рубрики',staff:'Доступ',processes:'Производственные сценарии',
  batches:'Пакетная подготовка',planning:'Автономное планирование',monitoring:'Мониторинг источников',
  archives:'Архив публикаций'
}

function OrganizationTools({name,org,workspace,onSaved,onReuse}) {
  switch(name){
    case 'archives': return <PublicationArchive org={org} channels={workspace.channels} onReuse={onReuse}/>
    case 'processes': return <ProcessBuilder organization={org}/>
    case 'batches': return <ProcessBatches organization={org} onDraft={onReuse}/>
    case 'planning': return <AutonomousPlan organization={org} onChanged={()=>onReuse()}/>
    case 'monitoring': return <FeedMonitor organization={org} onAccepted={onReuse}/>
    case 'ai': return <><FreeAiProviders organization={org}/><ModelRoutes org={org}/><EditorPrompts organization={org.id}/><AiRules org={org}/><AiHistory org={org}/></>
    case 'rubrics': return <RubricCatalog org={org} rubrics={workspace.rubrics} onSaved={onSaved}/>
    case 'staff': return <><Staff organization={org}/><AccountAdministration org={org.id}/><SecurityJournal org={org.id}/><CredentialVersions org={org.id}/></>
    default: return null
  }
}

const adminSections=new Set(['ai','rubrics','staff'])
const toolGroups=[
  ['Публикации',['archives','monitoring','rubrics']],
  ['Автоматизация',['processes','batches','planning','ai']],
  ['Доступ',['staff']]
]

function SettingsSection({organizations,name,workspace,onSaved,onReuse}) {
  const [recent,setRecent]=useState([])
  const org=organizations.find(item=>item.id===recent[0]) || organizations[0]
  const content=useRef(new Map())
  useEffect(()=>{
    const details=content.current.get(org?.id)?.querySelector('details')
    if(details)details.open=true
  },[org?.id,name])
  return <main className="shell page settings-page settings-focused" data-workspace-target={name}>
    <a href="#settings" className="settings-back"><ArrowLeft size={15} aria-hidden="true"/>Организации и каналы</a>
    <header className="page-heading"><h1>{sectionNames[name]}</h1></header>
    {organizations.length>1 && <section className="settings-picker" aria-label="Выбор организации">
      <div>{organizations.map(item=><button type="button" key={item.id} aria-pressed={item.id===org?.id}
        onClick={()=>setRecent(items=>[item.id,...items.filter(id=>id!==item.id)])}>
        {item.id===org?.id && <Check size={14} aria-hidden="true"/>}{item.name}</button>)}</div>
    </section>}
    {organizations.filter((item,index)=>index===0 || recent.includes(item.id)).map(item=>
      <section key={item.id} hidden={item.id!==org?.id} className="settings-org settings-tool-page" aria-label={item.name}
        ref={node=>{if(node)content.current.set(item.id,node);else content.current.delete(item.id)}}>
      <header className="settings-org-header"><Building2 size={19} aria-hidden="true"/><h2>{item.name}</h2></header>
      <div className="settings-tool-list" data-workspace-target={name}>
        <OrganizationTools name={name} org={item} workspace={workspace} onSaved={onSaved} onReuse={onReuse}/>
      </div>
    </section>)}
    {!org && <p role="status">Для выбранной организации раздел «{sectionNames[name]}» недоступен.</p>}
  </main>
}

export default function OrganizationSettings({workspace,selected,targetSection,onSaved,onReuse,onCreated,logout}) {
  const panels=useRef(new Map())
  const globalHeading=useRef(null)
  const organizations=workspace.organizations.filter(org=>selected==='all'||org.id===selected)
  const canAdd=workspace.organizations.some(org=>org.role==='admin')
  if(Object.hasOwn(sectionNames,targetSection)){
    const eligible=adminSections.has(targetSection)?organizations.filter(org=>org.role==='admin'):organizations
    return <SettingsSection key={targetSection} organizations={eligible} name={targetSection}
      workspace={workspace} onSaved={onSaved} onReuse={onReuse}/>
  }
  if(targetSection==='delivery')return <main className="shell page settings-page settings-focused" data-workspace-target="delivery">
    <a href="#settings" className="settings-back"><ArrowLeft size={15} aria-hidden="true"/>Организации и каналы</a>
    <header className="page-heading"><h1>Управление доставкой</h1></header><DeliveryControl/>
  </main>

  function jumpTo(heading){
    heading?.scrollIntoView({block:'start'})
    heading?.focus({preventScroll:true})
  }
  return <main className="shell page settings-page">
    <header className="page-heading settings-heading"><h1>Организации и каналы</h1>
      {canAdd && <AddOrganization onCreated={onCreated}/>}</header>
    <nav className="settings-directory" aria-label="Разделы настроек">
      {organizations.map(org=><button key={org.id} type="button" onClick={()=>jumpTo(panels.current.get(org.id))}>
        <Building2 size={18} aria-hidden="true"/><span>{org.name}</span><ArrowDown size={15} aria-hidden="true"/>
      </button>)}
      <button type="button" onClick={()=>jumpTo(globalHeading.current)}><SlidersHorizontal size={17} aria-hidden="true"/><span>Общие настройки</span><ArrowDown size={15} aria-hidden="true"/></button>
    </nav>
    <div data-workspace-target="channels"><ChannelSetup workspace={workspace} selected={selected} onSaved={onSaved}/></div>
    {organizations.map(org=>{
      const channels=workspace.channels.filter(channel=>channel.org_id===org.id)
      return <section className="settings-org" key={org.id} aria-label={org.name}>
        <header className="settings-org-header"><Building2 size={21} aria-hidden="true"/>
          <h2 tabIndex={-1} ref={node=>{if(node)panels.current.set(org.id,node);else panels.current.delete(org.id)}}>{org.name}</h2>
        </header>
        <div className="settings-profile"><SettingsForm organization={org} onSaved={onSaved}/>
          {org.role==='admin' && <CatalogSettings org={org} channels={workspace.channels} rubrics={workspace.rubrics}/>}
        </div>
        <div className="settings-channel-section"><h3>Каналы</h3>
          <div className="settings-channel-grid">{channels.map(channel=>
            <SettingsForm key={channel.id} organization={org} channel={channel} onSaved={onSaved}/>)}</div>
          {org.role==='admin' && <AddChannel org={org} channels={workspace.channels} onSaved={onSaved}/>}
        </div>
        {toolGroups.map(([label,names])=>{
          const available=names.filter(name=>!adminSections.has(name)||org.role==='admin')
          if(!available.length)return null
          return <div className="settings-tool-group" key={label}>
            <h3>{label}</h3><div className="settings-tool-list">{available.map(name=>
              <div data-workspace-target={name} key={name}>
                <OrganizationTools name={name} org={org} workspace={workspace} onSaved={onSaved} onReuse={onReuse}/>
              </div>)}</div>
          </div>
        })}
      </section>
    })}
    <section className="settings-global"><h2 tabIndex={-1} ref={globalHeading}>Общие настройки всех организаций</h2>
      <DeliveryControl/><ProcessWorkerControl/>
      {logout && <PersonalPassword logout={logout}/>}
    </section>
  </main>
}

