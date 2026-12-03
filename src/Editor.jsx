import './editor-workspace.css'
import {MaterialPreparation} from './MaterialPreparation'
import {LinkedProductionFacts} from './ProductionEvents'
import {editorialTasks,taskLabels} from './editorial-tasks'
import {EditorialRepeats} from './EditorialRepeats'
import {editorialInputs,reviewLevels} from './editorial-evidence'
import {EditorialContext} from './EditorPrompts'
import {compareSources,comparisonKey} from './source-comparison'
import {FactResearch} from './FactResearch'
import {IntakeScenario} from './IntakeScenario'
import {KnowledgeSourcePicker,KnowledgeRevisionCheck} from './KnowledgeSourcePicker'
import VisualProject,{VideoStoryboard} from './VisualProject'
import {PhotoVariant} from './PhotoVariant'
import {AssetRights} from './AssetRights'
import {ImageReferences} from './ImageReferences'
import {SourcePage} from './SourcePage'
import {DisclosurePolicy} from './DisclosurePolicy'
import {SourceSearch} from './SourceSearch'
import {DeferredAiRequests, PublicAiPermission, confirmPublicAi} from './DeferredAiRequests'
import {PlacementStatistics} from './PlacementStatistics'
import {PlacementEdits} from './PlacementEdits'
import {ManualPlacement,PostDeliveries} from './Delivery'
import ChannelFiles,{ChannelPackage,makePackage,PackageOriginals} from './ChannelFiles'
import {AssignmentFields,RevisionTask} from './RevisionTasks'
import VideoExport from './VideoExport'
import {adaptationChanges} from './editorial-fields'
import {FieldList,PreviewChecks,StructureFields,TextEditions,useCatalog} from './EditorialCatalog'
import CoverExport from './CoverExport'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pendingSave, replaySave, writeRecovery } from './editor-recovery'
import { api } from './Access'
import { ArrowLeft, ArrowRight, Bold, BookOpen, CalendarDays, CheckCheck, Copy, FileText, ImagePlus, Italic, List, Paperclip, Settings2, Sparkles } from 'lucide-react'
import {channelNames,channelNetwork} from './channel-address'
import { platforms, statuses, todayKey } from './calendar'
import { effectivePlatformFiles, materialFormats, telegramCaption, plainText, publicationText, postPlatforms, renderTemplate, resizeImage, seriesLayout, templateFor, templateKey } from './editor-data'

import {uploadOriginal} from './original-upload'
function IntakeRecognition({id,onAppend}) {
  const [mode,setMode]=useState('ocr')
  return <div><label>Обработка вложения<select value={mode} onChange={event=>setMode(event.target.value)}>
    <option value="ocr">Текст изображения</option><option value="transcript">Речь в видео, WAV, MP3 или OGG</option></select></label>
    <RecognitionResult key={id+mode} id={id} mode={mode} onAppend={onAppend}/></div>
}
function RecognitionResult({id,mode,onAppend}) {
  const path='/assets/'+id+'/recognition-jobs'
  const [busy,setBusy]=useState(false),[job,setJob]=useState(null),[refresh,setRefresh]=useState(0)
  const [text,setText]=useState(''),[message,setMessage]=useState(''),[stale,setStale]=useState(false)
  useEffect(()=>{
    let live=true,timer
    async function read(){
      try{
        const rows=await api(path)
        if(!live)return
        const current=rows.find(row=>row.kind===mode)
        setJob(current ?? null)
        if(current && ['queued','running'].includes(current.state)){
          timer=setTimeout(read,4000)
          return
        }
        const {result}=await api('/assets/'+id+'/'+mode)
        if(live && result){
          setText(result.text);setStale(Boolean(result.stale))
          setMessage(result.stale?'Модель или программа изменилась. Можно повторить распознавание.':result.text?'Загружен сохранённый результат распознавания.':'В сохранённом результате текст не найден.')
        }
      }catch(e){if(live)setMessage(e.message)}
    }
    read()
    return ()=>{live=false;clearTimeout(timer)}
  },[path,id,mode,refresh])
  async function change(action){
    setBusy(true);setMessage('')
    try{
      const row=action==='create'?await api(path,'POST',{kind:mode}):await api(path+'/'+job.id+'/'+action,'POST',{})
      setJob(row)
    }catch(e){setMessage(e.message)}
    finally{setBusy(false);setRefresh(n=>n+1)}
  }
  const label={queued:'В очереди',running:'Обрабатывается',done:'Обработка завершена',failed:'Ошибка обработки',cancelled:'Отменено'}
  return <div>
    {(!job || stale && job.state==='done') && <button type="button" className="secondary" disabled={busy || Boolean(text) && !stale} onClick={()=>change('create')}>
      {mode==='transcript'?'Расшифровать аудиозапись':'Распознать текст изображения'}</button>}
    {job && <p role="status">{label[job.state]}{job.detail?' · '+job.detail:''}</p>}
    {['queued','running'].includes(job?.state) && <button type="button" className="secondary" disabled={busy} onClick={()=>setRefresh(n=>n+1)}>Обновить состояние</button>}
    {job?.state==='queued' && <button type="button" className="secondary" disabled={busy} onClick={()=>change('cancel')}>Отменить обработку</button>}
    {['failed','cancelled'].includes(job?.state) && <button type="button" className="secondary" disabled={busy} onClick={()=>change('retry')}>Повторить обработку</button>}
    {text && <><label>Проверьте распознанный текст<textarea rows={5} value={text} onChange={event=>setText(event.target.value)}/></label>
      <button type="button" className="secondary" onClick={()=>{onAppend(text);setText('');setMessage('Текст добавлен в черновик.')}}>Добавить к общему тексту</button>
    </>}
    <small role="status">{message}</small></div>
}

function OriginalFile({id,references,channel,channelFiles,onAttach,disabled}) {
  const [asset,setAsset]=useState(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    let timer
    async function refresh() {
      try {
        const value=await api('/assets/'+id)
        if(!active) return
        setAsset(value)
        setError('')
        if(value.state==='quarantine') timer=setTimeout(refresh,5000)
      } catch(e) {
        if(!active) return
        setError(e.message)
        if(!e.status || e.status>=500 || e.status===429) timer=setTimeout(refresh,15000)
      }
    }
    refresh()
    return ()=>{active=false;clearTimeout(timer)}
  },[id])
  if(error) return <small role="alert">{error}</small>
  if(!asset) return null
  return asset.state==='clean'?<><a href={'/api/assets/'+id+'/download'} download>Скачать оригинал · {asset.name}</a>
    {channel && onAttach && <button type="button" className="secondary"
      disabled={disabled || channelFiles.length>=10 || channelFiles.some(file=>file.id===id)}
      onClick={()=>onAttach(channel,{id,name:asset.name,caption:''})}>
      {channelFiles.some(file=>file.id===id)?'Добавлено во вложения':'Добавить во вложения'} · {platforms[channel]}
    </button>}
    <AssetRights key={'rights-'+id} id={id} references={references}/>{/\.(mp4|mov|m4v)$/i.test(asset.name) && <VideoExport key={'video-'+id} id={id} organization={asset.organization} onAttach={channel && onAttach ? file=>onAttach(channel,file):undefined}/>}</>:
    <><small>{asset.name} · {asset.state==='quarantine'?'Оригинал в карантине':'Оригинал недоступен для скачивания'}</small><AssetRights key={id} id={id} references={references}/></>
}

function SourceCitation({item}) {
  return <div className="my-2 rounded border p-2">
    <a className="break-all" href={item.url} target="_blank" rel="noreferrer">
      {item.knowledgeRef?'Открыть документ базы знаний · редакция '+item.knowledgeRef.revision+' · страница или часть '+item.knowledgeRef.page:item.url}</a>
    {item.knowledgeRef?' · Дата сверки ':' · '}<time dateTime={item.date}>{item.date}</time>
    <blockquote className="whitespace-pre-wrap">{item.excerpt}</blockquote>
    {item.knowledgeRef && <a href={item.url+'/original'}>Скачать оригинал редакции {item.knowledgeRef.revision}</a>}
  </div>
}
function FactSummary({material,title}) {
  if(!material.facts?.length) return null
  const checked=material.facts.filter(fact=>fact.verified).length
  return <details>
    <summary>{title} · сверено {checked} из {material.facts.length}</summary>
    <ul>{material.facts.map(fact=>{
      const source=material.sources?.find(item=>item.id===fact.sourceId)
      return <li className="my-2" key={fact.id}>
        <strong>{fact.verified?'Сверено':'Требует сверки'}</strong>
        <p className="whitespace-pre-wrap">{fact.claim || 'Формулировка не заполнена'}</p>
        {source?<SourceCitation item={source}/>:<small>Источник не указан</small>}
      </li>
    })}</ul>
  </details>
}

function ApprovalSnapshot({postId,revision}) {
  const [snapshot,setSnapshot]=useState(null)
  const [manual,setManual]=useState(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const includedIds=new Set(snapshot?.platforms.flatMap(platform=>effectivePlatformFiles(snapshot,platform).map(file=>file.id)))
  const credits=Object.entries(snapshot?.approvedFiles??{}).filter(([id,file])=>includedIds.has(id) && file.rights)
  async function show() {
    setLoading(true)
    setError('')
    try { setSnapshot(await api('/posts/'+postId+'/approvals/'+revision)) }
    catch(e) { setError(e.message) }
    finally { setLoading(false) }
  }
  return <div>
    <button className="secondary" type="button" disabled={loading}
      onClick={()=>snapshot?setSnapshot(null):show()}>{snapshot?'Скрыть согласованный текст':'Открыть согласованный текст'}</button>
    {error && <p role="alert">{error}</p>}
    {snapshot && <section aria-label="Согласованный текст"><h3>{snapshot.title}</h3>
      <FormattedText text={snapshot.body || ''}/>
      {snapshot.platforms.map(platform=>{
        const files=effectivePlatformFiles(snapshot,platform)
        return <div key={platform}><strong>{platforms[platform]}</strong>
          <FormattedText text={publicationText(snapshot,platform)}/>
          {files.length>0 && <ol>{files.map((file,index)=>
            <li key={file.id+'-'+index}>{index+1}. {snapshot.approvedFiles?.[file.id]?.name ?? file.name ?? 'Общее изображение'}
              {file.caption && <p className="whitespace-pre-wrap">{file.caption}</p>}
            </li>)}</ol>}
          <button type="button" className="secondary" disabled={loading} onClick={async()=>{
            setLoading(true);setError('')
            try{
              setManual(null)
              const files=await makePackage(snapshot,platform,{approved:true})
              if(files)setManual({platform,files})
            }
            catch(e){setError(e.message)}
            finally{setLoading(false)}
          }}>Скачать согласованный комплект для {platforms[platform]}</button>
          <PackageOriginals platform={platform} files={manual?.platform===platform?manual.files:null}/>
        </div>
      })}
      {credits.length>0 &&
        <section aria-label="Атрибуция согласованных файлов"><h4>Авторство и условия на момент согласования</h4>
          {credits.map(([id,{name,rights}])=>
            <div key={id}><strong>{name}</strong><p>{rights.author || 'Автор не указан'} · {rights.source || 'Источник не указан'} {rights.sourceDate}</p>
              <p className="whitespace-pre-wrap">{rights.terms || 'Условия использования не указаны'}</p>
              <small>{rights.verified?'Сведения проверены редактором':'Сведения ожидают проверки'}</small>
            </div>)}</section>}
      {snapshot.releaseReview && <details><summary>Предвыпускная проверка</summary><p>{new Date(snapshot.releaseReview.checkedAt).toLocaleString('ru-RU')} · {snapshot.releaseReview.mode==='model'?'правила и независимая модель':'правила организации'}</p>
        {snapshot.rubricFrequency && <p>{snapshot.rubricFrequency}</p>}{snapshot.releaseReview.repeats?.matches?.map(row=><p key={row.id}>{row.title} · {row.reasons.join(', ')}</p>)}
        {snapshot.releaseReview.repeats?.notice && <small>{snapshot.releaseReview.repeats.notice}</small>}
        {snapshot.releaseReview.versions?.map(v=><p key={v.keys.join(',')}>{v.keys.join(', ')} · {v.model}: {v.findings.map(f=>f.comment).join(' · ')||'Замечаний нет'}</p>)}</details>}
      <FactSummary material={snapshot} title="Факты на момент согласования"/>
      {(snapshot.sources?.length>0 || snapshot.sourceConflict?.trim()) && <section aria-label="Источники согласованной версии">
        <h4>Источники на момент согласования</h4>
        {snapshot.sources?.map(item=><SourceCitation key={item.id} item={item}/>)}
        {snapshot.sourceConflict?.trim() && <p className="whitespace-pre-wrap text-amber-800"><strong>Расхождение в источниках</strong><br/>{snapshot.sourceConflict}</p>}
      </section>}
    </section>}
  </div>
}

function WorkflowHistory({post}) {
  const [open,setOpen]=useState(false)
  const [result,setResult]=useState(null)
  useEffect(()=>{
    if(!open) return
    let active=true
    setResult(null)
    api('/posts/'+post.id+'/history').then(events=>{if(active)setResult({events})})
      .catch(error=>{if(active)setResult({error:error.message})})
    return ()=>{active=false}
  },[open,post.id,post.revision,post.status,post.placed?.length])
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>История согласования и размещений</summary>
    {open && (!result?<p>Загрузка…</p>:result.error?<p role="alert">{result.error}</p>:
      result.events.length?<ol>{result.events.map(event=><li key={[event.revision,event.kind,event.platform].join('-')}>
        <strong>{event.kind==='return'?'Возврат на доработку':event.kind==='approve'?'Согласование':'Размещение · '+platforms[event.platform]}</strong>
        {event.reason && <p>{event.reason}</p>}
        {event.published_at && <p>Время публикации · {new Date(event.published_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
        {event.external_id && <p>ID публикации · {event.external_id}</p>}
        {event.publication_url && <a href={event.publication_url} target="_blank" rel="noopener noreferrer">Открыть публикацию</a>}
        <div>Версия {event.revision} · {event.login} · {new Date(event.occurred).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</div>
        {event.kind==='approve' && <ApprovalSnapshot postId={post.id} revision={event.revision}/>}
      </li>)}</ol>:<p>Подтверждений пока нет.</p>)}
  </details>
}

function readTemplates() {
  try { return JSON.parse(localStorage.getItem(templateKey)) || {} } catch { return {} }
}

function formattedParts(text) {
  return text.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_)/g).map((part,index)=>{
    if(index%2===0) return {text:part}
    if(part.startsWith('**')) return {tag:'strong',text:part.slice(2,-2)}
    return {tag:'em',text:part.slice(1,-1)}
  })
}

function PreviewAttachment({file,platform,common}) {
  const [failed,setFailed]=useState(false)
  const photo=common || file.variantOf || /\.(?:png|jpe?g|jfif|gif|webp|avif)$/i.test(file.name)
  const showCaption=platform==='telegram' && file.caption
  const path='/api/assets/'+encodeURIComponent(file.id)+(file.variantOf?'/photo-preview':'/download')
  return <figure className="m-0">
    {photo && !failed ? <img src={path} alt={file.caption || file.name || 'Изображение публикации'} onError={()=>setFailed(true)}/> :
      /\.(?:mp4|webm|mov)$/i.test(file.name||'') && !failed ? <video playsInline controls preload="metadata" style={{maxWidth:'100%'}} src={path} onError={()=>setFailed(true)}/> :
      /\.(?:mp3|wav|ogg|m4a)$/i.test(file.name||'') && !failed ? <audio controls preload="metadata" src={path} onError={()=>setFailed(true)}/> :
      <p className="px-3 py-2"><a href={path} target="_blank" rel="noreferrer">Скачать вложение</a> · {file.name || 'Изображение публикации'}{photo && <> · Изображение недоступно. <button type="button" className="underline" onClick={()=>setFailed(false)}>Повторить просмотр</button></>}</p>}
    {showCaption && <figcaption className="px-3 pb-2 whitespace-pre-wrap">{file.caption}</figcaption>}
  </figure>
}

function FormattedText({text}) {
  const links=value=>value.split(/(https?:\/\/[^\s<>"«»]+)/g).map((part,i)=>/^https?:\/\//.test(part)?
    <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a>:part)
  return formattedParts(text).map(({tag:Tag,text:value},index)=>Tag?<Tag key={index}>{links(value)}</Tag>:<span key={index}>{links(value)}</span>)
}

async function copyFormatted(text) {
  const block=document.createElement('div')
  for(const part of formattedParts(text)){
    const lines=part.text.split('\n')
    lines.forEach((line,index)=>{
      if(index) block.append(document.createElement('br'))
      const node=part.tag?document.createElement(part.tag):document.createTextNode('')
      node.textContent=line
      block.append(node)
    })
  }
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain':new Blob([plainText(text)],{type:'text/plain'}),
    'text/html':new Blob([block.innerHTML],{type:'text/html'})
  })])
}

function MaterialFacts({facts,sources,onChange,materials}) {
  const [claim,setClaim]=useState('')
  function change(id,fields) {
    onChange(facts.map(fact=>fact.id===id?{...fact,...fields}:fact))
  }
  return <details className="wide"><summary>Факты материала · {facts.length}</summary>
    {facts.map(fact=><fieldset key={fact.id} className="my-2 grid gap-2 rounded border p-2">
      <label>Утверждение<textarea value={fact.claim} maxLength={1000} onChange={event=>change(fact.id,{claim:event.target.value,verified:false,state:'pending'})}/></label>
      <label>Подтверждающий источник<select value={fact.sourceId || ''} onChange={event=>change(fact.id,{sourceId:event.target.value,verified:false,state:'pending'})}>
        <option value="">Не выбран</option>
        {sources.map(item=><option key={item.id} value={item.id}>{item.date} · {item.excerpt.slice(0,100)}</option>)}
      </select></label>
      <label><input type="checkbox" checked={fact.verified} disabled={!fact.claim.trim() || !fact.sourceId}
        onChange={event=>change(fact.id,{verified:event.target.checked,state:event.target.checked?'confirmed':'pending'})}/> Факт сверен с источником</label>
      <label>Состояние утверждения<select value={fact.state||(fact.verified?'confirmed':'pending')} onChange={e=>change(fact.id,{state:e.target.value,verified:e.target.value==='confirmed'})}>
        <option value="pending">На проверке</option><option value="confirmed" disabled={!fact.claim.trim()||!fact.sourceId}>Подтверждено</option>
        <option value="disputed">Спорное</option><option value="outdated">Устарело</option></select></label>
      <label>Ответственный за проверку<input maxLength={180} value={fact.assignee||''} onChange={e=>change(fact.id,{assignee:e.target.value})}/></label>
      <label>Следующая проверка<input type="date" value={fact.due||''} onChange={e=>change(fact.id,{due:e.target.value})}/></label>
      <small>Связанные карточки: {(materials||[]).filter(p=>p.facts?.some(f=>f.id===fact.id)).map(p=>p.title+' · ред. '+p.revision).join(', ')||'текущая'}</small>
      <button type="button" className="secondary" onClick={()=>onChange(facts.filter(item=>item.id!==fact.id))}>Убрать факт</button>
    </fieldset>)}
    <label>Новое утверждение<input value={claim} maxLength={1000} onChange={event=>setClaim(event.target.value)}/></label>
    <button className="secondary" type="button" disabled={!claim.trim() || facts.length>=50} onClick={()=>{
      onChange([...facts,{id:crypto.randomUUID(),claim:claim.trim(),sourceId:'',verified:false}]);setClaim('')
    }}>Добавить факт</button>
  </details>
}

function MaterialSources({publicSearchSubject,organization,items,note,onItems,onNote,topic,resolution,onResolution}) {
  const empty={url:'',date:'',excerpt:''}
  const [entry,setEntry]=useState(empty)
  const [error,setError]=useState('')
  const [query,setQuery]=useState('')
  const [matches,setMatches]=useState(null)
  const [loading,setLoading]=useState(false)
  const [archiveError,setArchiveError]=useState('')
  async function searchArchive() {
    setLoading(true);setArchiveError('');setMatches(null)
    try { setMatches(await api('/organizations/'+organization+'/archive?q='+encodeURIComponent(query.trim()))) }
    catch(problem) {setArchiveError(problem.message)}
    finally {setLoading(false)}
  }
  function selectArchive(row) {
    setEntry({url:row.source_url,date:todayKey(new Date(row.published_at)),excerpt:row.original_text.slice(0,4000)})
    setMatches(null)
    setError(row.original_text.length>4000?'Перенесены первые 4000 символов. Выберите нужную выдержку перед прикреплением.':'')
  }
  function add() {
    try {
      const url=new URL(entry.url.trim())
      if(!['https:','http:'].includes(url.protocol) || url.username || url.password) throw new Error()
    } catch {setError('Введите ссылку HTTP или HTTPS без данных для входа.');return}
    if(!entry.date || !entry.excerpt.trim()) {setError('Укажите дату источника и выдержку.');return}
    onItems([...items,{...entry,url:entry.url.trim(),excerpt:entry.excerpt.trim(),id:crypto.randomUUID()}])
    setEntry(empty);setError('')
  }
  return <details className="wide"><summary>Источники и расхождения · {items.length}</summary>
    {items.map(item=><div key={item.id}><SourceCitation item={item}/>
      {item.knowledgeRef && <KnowledgeRevisionCheck key={item.url} organization={organization} reference={item.knowledgeRef}/>}
      {item.snapshotId && <SourcePage organization={organization} snapshotId={item.snapshotId} excerpt={item.excerpt}/>}
      <button type="button" className="secondary" onClick={()=>onItems(items.filter(row=>row.id!==item.id))}>Убрать источник</button>
    </div>)}
    {items.length<30 && <div className="grid gap-2">
      <KnowledgeSourcePicker organization={organization} topic={topic} items={items} onAttach={source=>onItems([...items,source])}/>
      <SourceSearch publicSearchSubject={publicSearchSubject} organization={organization} selectionBlocked={Boolean(entry.url || entry.date || entry.excerpt)}
        onSelect={row=>{
          setEntry({...(row.snapshotId?{snapshotId:row.snapshotId}:{}),url:row.url,date:/^\d{4}-\d{2}-\d{2}$/.test(row.date)?row.date:'',excerpt:(row.excerpt || '').slice(0,4000)})
          setError('')
        }}/>
      <details><summary>Выбрать публикацию из архива организации</summary>
        <label>Поиск в архиве<input value={query} maxLength={250} placeholder="Фраза, ссылка или идентификатор"
          onChange={event=>{setQuery(event.target.value);setMatches(null)}} disabled={loading}
          onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();searchArchive()}}}/></label>
        <button className="secondary" type="button" disabled={loading} onClick={searchArchive}>{loading?'Поиск…':'Найти публикации'}</button>
        {archiveError && <p role="alert">{archiveError}</p>}
        {matches?.length===0 && <p>Совпадений в архиве организации нет.</p>}
        {matches?.length===50 && <p>Показаны первые 50 совпадений. Уточните запрос для поиска остальных.</p>}
        <ul className="max-h-60 overflow-auto">{matches?.map(row=><li key={row.id} className="my-2">
          <strong>{platforms[row.platform]} · {todayKey(new Date(row.published_at))} · {row.external_id}</strong>
          <p>{row.original_text.slice(0,200)}</p>
          <button type="button" className="secondary" disabled={Boolean(entry.url || entry.date || entry.excerpt)}
            onClick={()=>selectArchive(row)}>Перенести в источник</button>
        </li>)}</ul>
        {matches?.length>0 && (entry.url || entry.date || entry.excerpt) && <small>Прикрепите текущую выдержку или очистите поля, чтобы выбрать другую.</small>}
      </details>
      <label>Ссылка на источник<input value={entry.url} maxLength={2048} onChange={e=>setEntry({url:e.target.value,date:entry.date,excerpt:entry.excerpt})}/></label>
      <label>Дата источника<input type="date" value={entry.date} onChange={e=>setEntry({...entry,date:e.target.value})}/></label>
      <label>Выдержка из источника<textarea value={entry.excerpt} rows={2} maxLength={4000} onChange={e=>setEntry({...entry,excerpt:e.target.value})}/></label>
      <button className="secondary" type="button" onClick={add}>Прикрепить источник</button>
      {error && <span role="alert">{error}</span>}
    </div>}
    <label>В чём расходятся источники<textarea value={note} rows={2} maxLength={2000}
      onChange={e=>onNote(e.target.value)} placeholder="Укажите спорные сведения для сверки"/></label>
    {compareSources(items).map((hit,i)=><details key={i}><summary>{hit.reason}</summary><blockquote>{hit.left}</blockquote><blockquote>{hit.right}</blockquote></details>)}
    {compareSources(items).length>0 && <label>Какое утверждение принято и на каком основании?<textarea maxLength={2000}
      value={resolution?.key===comparisonKey(items)?resolution.note:''} onChange={e=>onResolution({key:comparisonKey(items),note:e.target.value})}/></label>}
    {note.trim() && <p className="text-amber-800">Есть расхождение в источниках</p>}
  </details>
}
export default function Editor({manualFocus, leaveEditorRef, recovery, revisionTask, workspace, materials, post, canMove, onTemplateSaved, onWorkflow, onClose, onSave, onDelete }) {
  const pageRef = useRef(null)
  const replaceDialog = useRef(null)
  const pendingExit = useRef(null)
  const sectionButtons = useRef({})
  const [section,setSection] = useState(() => manualFocus?.current?.material===post ? 'publish' : 'text')
  const sections = [
    ['text','Текст',FileText], ['media','Материалы',Paperclip],
    ['plan','Планирование',CalendarDays], ['publish','Публикация',CheckCheck],
  ]
  function goToSection(id,focus=false) {
    setSection(id)
    if(focus) requestAnimationFrame(()=>sectionButtons.current[id]?.focus())
  }
  const textArea = useRef(null)
  const request = useRef(null)
  const [original] = useState(() => ({ ...post, platforms: postPlatforms(post),
    format:post.format ?? '',
    eventDate:post.eventDate ?? '',preparationDue:post.preparationDue ?? '',approvalDue:post.approvalDue ?? '',
    versions: post.versions ?? {}, hashtags: post.hashtags ?? '', image: post.image ?? '' }))
  const [draft, setDraft] = useState(recovery?.draft ?? original)
  const [adaptation,setAdaptation]=useState(null)
  const names={...platforms,...channelNames(workspace.channels,draft.organization,platforms)}
  const latestDraft = useRef(draft)
  const initialDraft = useRef(original)
  const workflowPending=useRef(false)
  const storage = useRef({ material:post, id: recovery?.id ?? post.id ?? crypto.randomUUID(), revision: recovery ? recovery.revision : post.revision, snapshot: JSON.stringify(original), attempt:replaySave(recovery), tail: Promise.resolve(), pending: 0 })
  const [saveState, setSaveState] = useState('')
  const [conflict, setConflict] = useState(recovery?.conflict ?? false)
  const [recoveryUnavailable, setRecoveryUnavailable] = useState(false)
  const [needsLogin,setNeedsLogin]=useState(false)
  const passwordInput=useRef(null)
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const closing = useRef(false)
  const attention = useRef(null)
  const lastEditorControl = useRef(null)
  useEffect(()=>{
    if(discardPrompt || conflict || needsLogin){
      attention.current?.scrollIntoView({block:'nearest'})
      attention.current?.querySelector('input,button')?.focus({preventScroll:true})
    }
  },[discardPrompt,conflict,needsLogin])
  function checkpoint(value) {
    const {id, revision, snapshot, attempt} = storage.current
    const pending = Boolean(attempt) || JSON.stringify(value) !== snapshot
    const ok = writeRecovery(workspace.user.id, pending ? {id, revision, draft:value, attempt:pendingSave(attempt,value)} : null)
    setRecoveryUnavailable(pending && !ok)
  }
  useEffect(() => {
    checkpoint(draft)
  }, [draft])
  function persist(value, background) {
    const record = storage.current
    const snapshot = JSON.stringify(value)
    record.pending++
    async function send(attempt, inBackground) {
      const item=attempt.draft
      let saved
      try {
        saved=await onSave({...item,id:record.id,revision:record.revision,
          title:item.title.trim(),time:item.date ? item.time : '',
          status:['ready','published'].includes(item.status) ? 'review' : item.status},inBackground,attempt.id)
      } catch(error) {
        if([400,413,422].includes(error.status)){
          record.attempt=null
          checkpoint(latestDraft.current)
        }
        throw error
      }
      record.material={...item,id:record.id,...saved}
      record.revision=saved.revision
      record.snapshot=JSON.stringify(item)
      record.attempt=null
      checkpoint(latestDraft.current)
    }
    const operation = record.tail.then(async () => {
      // Settle an earlier request with its original data before advancing the local revision.
      if(record.attempt) {
        await send(record.attempt,true)
        if(snapshot===record.snapshot){
          if(!background)onClose()
          else if (JSON.stringify(latestDraft.current)===snapshot) setSaveState('Сохранено на сервере')
          return
        }
      }
      if (background && snapshot === record.snapshot) return
      if (background) setSaveState('Сохраняем…')
      record.attempt={id:crypto.randomUUID(),draft:value}
      checkpoint(latestDraft.current)
      await send(record.attempt,background)
      if (background && JSON.stringify(latestDraft.current)===snapshot) setSaveState('Сохранено на сервере')
    })
    const settled = operation.finally(() => { record.pending-- })
    record.tail = settled.catch(error => {
      if (error.status === 409) setConflict(true)
      if (error.status === 401) setNeedsLogin(true)
    })
    return settled
  }
  useEffect(() => {
    if (!storage.current.pending && !storage.current.attempt && JSON.stringify(draft) === storage.current.snapshot) return
    if (conflict || needsLogin) return
    if (!storage.current.attempt && JSON.stringify(draft)===storage.current.snapshot) {
      setSaveState(storage.current.revision?'Сохранено на сервере':'')
      return
    }
    if (!draft.title.trim() || !draft.platforms.length) {
      setSaveState(!draft.title.trim()?'Введите заголовок для сохранения':'Выберите площадку в разделе «Планирование»')
      return
    }
    setSaveState('Есть несохранённые изменения')
    const timer = setTimeout(() => {
      if (!closing.current) persist(draft, true).catch(error => setSaveState(error.message))
    }, 900)
    return () => clearTimeout(timer)
  }, [draft, conflict, needsLogin])
  useEffect(() => {
    function retry() {
      const current = latestDraft.current
      if (!closing.current && !conflict && !needsLogin && current.title.trim() && current.platforms.length)
        persist(current, true).catch(error => setSaveState(error.message))
    }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [conflict, needsLogin])
  async function resumeSession() {
    setBusy('login')
    try {
      await api('/session','POST',{login:workspace.user.login,password:passwordInput.current.value})
      setNeedsLogin(false)
      tell('')
    } catch(error) { tell(error.message,true) }
    finally { setBusy('') }
  }
  useEffect(() => {
    function warn(event) {
      if (storage.current.attempt || JSON.stringify(draft) !== storage.current.snapshot) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draft])
  async function savePackageDraft(){
    if(!draft.title.trim())return draft.id
    await persist(draft,true)
    return storage.current.id
  }
  async function closeEditor(destination) {
    if (closing.current || uploading || busy) return
    lastEditorControl.current = document.activeElement
    pendingExit.current = typeof destination==='function' ? destination : onClose
    closing.current = true
    setBusy('save')
    try {
      await storage.current.tail
      if (storage.current.attempt || JSON.stringify(draft) !== storage.current.snapshot) {
        if (conflict || !draft.title.trim() || !draft.platforms.length) {
          setDiscardPrompt(true)
          return
        }
        await persist(draft,true)
      }
      pendingExit.current()
    } catch (error) { tell(error.message,true) } finally { closing.current = false; setBusy('') }
  }
  useLayoutEffect(()=>{
    if (!leaveEditorRef) return
    leaveEditorRef.current=closeEditor
    return ()=>{ if(leaveEditorRef.current===closeEditor)leaveEditorRef.current=null }
  })
  const role=workspace.organizations.find(org=>org.id===draft.organization)?.role
  const canApprove=['admin','approver'].includes(role)
  const personalDraft=role==='admin' && draft.status==='draft' && (!post.id || post.status==='draft')
  const dirty = JSON.stringify(initialDraft.current) !== JSON.stringify(draft)
  async function workflow(action) {
    if(workflowPending.current || closing.current || uploading || busy)return
    workflowPending.current=true
    setBusy('workflow')
    try{
      if(action.kind==='mark_ready'){
        await persist(draft,true)
        await onWorkflow(action,storage.current.material,current)
      }else await onWorkflow(action,post,current)
    }catch(error){tell(error.message,true)}
    finally{workflowPending.current=false;setBusy('')}
  }
  const [legacyTemplates] = useState(readTemplates)
  const templates={...legacyTemplates}
  const scoped=workspace.templates.filter(row=>row.org_id===draft.organization)
  for(const row of scoped) templates[row.platform]={...templates[row.platform],[row.scope]:row}
  const [templateScope, setTemplateScope] = useState('')
  const [templatePanel, setTemplatePanel] = useState(false)
  const [templateDrafts,setTemplateDrafts]=useState({})
  const [current, setCurrent] = useState(()=>{
    const resume=manualFocus?.current
    return resume?.material===post && draft.platforms.includes(resume.platform)?resume.platform:draft.platforms[0]
  })
  const [editing, setEditing] = useState('base')
  const [busy, setBusy] = useState('')
  const [aiSourceIds,setAiSourceIds]=useState([])
  const evidence=(draft.sources ?? []).filter(source=>aiSourceIds.includes(source.id))
  const [assignee,setAssignee]=useState('')
  const [due,setDue]=useState('')
  const [returnReason,setReturnReason]=useState('')
  const [uploading, setUploading] = useState(false)
  function attachChannelFile(channel,file) {
    setDraft(previous=>{
      const files=previous.channelFiles?.[channel] ?? []
      if(!previous.platforms.includes(channel) || files.length>=10 || files.some(item=>item.id===file.id))return previous
      return {...previous,channelFiles:{...previous.channelFiles,[channel]:[...files,file]}}
    })
  }
  const [feedback, setFeedback] = useState({ message: '', error: false })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const update = (name, value) => setDraft((previous) => ({ ...previous, [name]: value }))
  const tell = (message, error = false) => setFeedback({ message, error })
  const field = (name) => ({ name, value: draft[name], onChange: (event) => update(name, event.target.value) })
  const composedPreview=draft.versions[current]!=null || Boolean(seriesLayout(draft,current)) || (['max','vk'].includes(channelNetwork(current)) && draft.channelFiles?.[current]?.some(file=>file.caption))
  const preview=composedPreview?publicationText(draft,current):draft.body
  const text = editing === 'base' ? draft.body : (draft.versions[current] ?? draft.body)
  const [catalog]=useCatalog(draft.organization)
  const [previewWidth,setPreviewWidth]=useState('auto')
  const brandColor=catalog?.settings.find(s=>s.kind==='profile')?.value.palette
  const orgRubrics=workspace.rubrics.filter(row=>row.org_id===draft.organization && row.state==='active')
  const rubrics = [...new Set([...orgRubrics.map(row=>row.name), ...(draft.tag ? [draft.tag] : [])])]
  const publication=publicationText(draft,current)
  const telegramFiles=effectivePlatformFiles(draft,channelNetwork(current)==='telegram'?current:'telegram')
  const telegramMediaCount=telegramFiles.length+Number(Boolean(draft.image && !draft.imageAssetId))
  const telegramCaptionMode=telegramMediaCount===1
  const copyText=channelNetwork(current)==='telegram' && telegramCaptionMode?telegramCaption(publication,telegramFiles[0]?.caption):publication
  const previewFiles=effectivePlatformFiles(draft,current).filter(file=>file.id!==draft.imageAssetId || !draft.image)
  const showCommon=draft.image && !previewFiles.some(file=>file.variantOf===draft.imageAssetId)
  const telegramLength = Array.from(plainText(copyText)).length
  const activeTemplate = templateFor(templates, current, templateScope)
  const draftKey=JSON.stringify([draft.organization,current,templateScope])
  const setting=templateDrafts[draftKey] ?? activeTemplate
  function setTemplateDraft(value) {
    setTemplateDrafts(previous=>{
      const next={...previous}
      if(value===null) delete next[draftKey]
      else next[draftKey]=value
      return next
    })
  }

  useEffect(() => {
    const element = pageRef.current
    if(manualFocus?.current?.material===post){
      manualFocus.current=null
      element.querySelector('#manual-publication-title')?.focus()
    }else element.querySelector('#editor-title')?.focus({preventScroll:true})
    return () => request.current?.abort()
  }, [])

  async function copyForPublication(value,formatted) {
    try {
      if(formatted)await copyFormatted(value)
      else await navigator.clipboard.writeText(plainText(value))
      tell(formatted?'Текст с оформлением скопирован.':'Текст для '+names[current]+' скопирован.')
    } catch { tell('Буфер обмена недоступен. Выделите текст в предпросмотре и скопируйте вручную.',true) }
  }

  function togglePlatform(key) {
    const next = draft.platforms.includes(key) ? draft.platforms.filter((item) => item !== key) : [...draft.platforms, key]
    update('platforms', next)
    if (!next.includes(current)) {
      setCurrent(next[0])
      setEditing('base')
    }
  }

  function setText(value) {
    if (editing === 'base') update('body', value)
    else setDraft((previous) => ({ ...previous, versions: { ...previous.versions, [current]: value } }))
  }

  function format(open, close = open) {
    const area = textArea.current
    const { selectionStart: start, selectionEnd: end } = area
    const selection = text.slice(start, end)
    setText(text.slice(0, start) + open + selection + close + text.slice(end))
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(start + open.length, end + open.length)
    })
  }

  function makeVersions(source, versions = {}, hashtags = draft.hashtags) {
    return Object.fromEntries(draft.platforms.map((key) => [key,
      renderTemplate(seriesLayout(draft,key) ?? templateFor(templates, key, draft.tag), draft.title.trim(), versions[key] ?? source, draft.tag, hashtags, draft.rubricSignature)]))
  }

  const [task,setTask]=useState(post.intake?'intake':post.eventDate?'occasion':post.archiveOrigin?'archive-analysis':'news'),[taskResult,setTaskResult]=useState(null)
  const [review,setReview]=useState(null)
  const [suggestion,setSuggestion]=useState(null)
  const targetVersion=editing==='base'?'base':current
  useLayoutEffect(()=>{latestDraft.current=draft},[draft])
  const canApply=suggestion && suggestion.organization===draft.organization && suggestion.target===targetVersion && suggestion.original===text
  const [externalOrg,setExternalOrg]=useState(null)
  const [queuedAi,setQueuedAi]=useState(null)
  const [sendInternalContext,setSendInternalContext]=useState(true)
  const internalContext=editorialInputs(draft,evidence,templates)
  const materialContext=sendInternalContext?internalContext:undefined
  const externalBlocked=Boolean(draft.dataClass!=='public' || !storage.current.revision || materialContext || evidence.length || draft.sourceConflict?.trim())
  useEffect(()=>{setExternalOrg(null)},[draft.organization,externalBlocked])
  async function publicSearchSubject(){
    const current=latestDraft.current
    if(current.dataClass!=='public'||current.sensitivityFlags?.length)throw new Error('В разделе допуска выберите внешнюю обработку публичного материала.')
    if(!current.title.trim())throw new Error('Укажите заголовок, чтобы сохранить класс материала.')
    await persist(current,true)
    return storage.current.id
  }
  async function assist(action) {
    if (request.current || !draft.title.trim() || !draft.platforms.length) return
    if (action === 'adapt' && !draft.body.trim()) return tell('Введите общий текст для адаптации.', true)
    let fragment=null
    if(action==='revise') {
      const {selectionStart:start,selectionEnd:end}=textArea.current
      if(!text.slice(start,end).trim()) return tell('Выделите фрагмент в поле текста.',true)
      fragment={start,end,original:text,target:targetVersion,organization:draft.organization}
      setSuggestion(null)
    }
    let allowExternal=false
    if(externalOrg===draft.organization && !externalBlocked) {
      setExternalOrg(null)
      if(!confirmPublicAi(action,'заголовок, рубрика, текст или выделенный фрагмент и выбранные площадки')) return
      try{await publicSearchSubject()}catch(error){return tell(error.message,true)}
      allowExternal=true
    }
    function applyResult(result) {
      if(latestDraft.current!==draft) {
        tell('Материал изменился во время запроса. Для текущей версии запросите ответ ещё раз.')
        return
      }
      const picked=result.selectedSources||[],usedSources=[...evidence,...picked]
      const mergedSources=[...(draft.sources||[]),...picked.filter(s=>!draft.sources?.some(old=>old.id===s.id))]
      if(editorialTasks[action]){
        setTaskResult({action,title:draft.title,org:draft.organization,sections:result.sections,context:result.editorialContext})
        return
      }
      const attribution=result.editorialContext?{lastEditorialContext:result.editorialContext}:{}
      if(action==='review') {
        const record={text,target:targetVersion,org:draft.organization,findings:result.findings,evidence:usedSources,createdAt:new Date().toISOString()}
        setReview(record)
        setDraft(previous=>({...previous,...attribution,sources:mergedSources,aiReviews:{...previous.aiReviews,[targetVersion]:record}}))
        return
      }
      if(fragment) {
        setSuggestion({...fragment,replacement:result.body,attribution})
        return
      }
      if(action==='adapt'){
        const versions=Object.fromEntries(draft.platforms.map(channel=>[channel,result.versions?.[channel]??result.body]))
        const changed=adaptationChanges(draft.body,versions,draft.facts)
        if(changed.length){
          const details=changed.map(r=>r.channel+' · '+[r.missing.length?'утрачено '+r.missing.join(', '):'',r.added.length?'добавлено '+r.added.join(', '):''].filter(Boolean).join(' / ')).join('; ')
          return tell('Адаптация требует исправления защищённых фактов. '+details,true)
        }
        const hashtags=(result.hashtags || []).join(' ')||draft.hashtags
        setAdaptation({source:draft,versions:makeVersions(result.body,result.versions,hashtags),hashtags,attribution})
        return
      }
      const hashtags = (result.hashtags || []).join(' ') || draft.hashtags
      setDraft((previous) => ({ ...previous, ...attribution, hashtags,
        ...(action === 'generate' ? {body:result.body,sources:mergedSources,generatedCitations:(result.citations??[]).map(({quote,source})=>({quote,sourceId:source?usedSources[source-1]?.id:null}))}: {}),
        ...(action === 'hashtags' ? {} : { versions: { ...makeVersions(result.body, result.versions, hashtags), ...previous.versions } }),
      }))
      tell(action === 'hashtags' ? 'Хештеги добавлены в отдельное поле.' : 'Обработка завершена. Ранее подготовленные версии сохранены.')
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(action)
    tell('')
    try {
      const response = await fetch('/api/editor-ai', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', 'x-editor-request':'1',Prefer:'respond-async' },
        body: JSON.stringify({ organization:draft.organization, action, ...(storage.current.revision?{materialId:storage.current.id}:{}), sourceCapacity:Math.min(8,30-(draft.sources?.length??0)), ...(materialContext?{materialContext}:{}), ...(allowExternal?{allowExternal:true}:{}), title: draft.title.trim(), category: draft.tag, body: fragment ? text.slice(fragment.start,fragment.end) : action === 'review' ? text : draft.body, channels: (fragment || action === 'review') && current ? [current] : draft.platforms, evidence:evidence.map(({date,excerpt,knowledgeRef})=>({date,excerpt,...(knowledgeRef?{knowledgeRef}:{})})), sourceConflict:draft.sourceConflict ?? '' }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if(controller.signal.aborted)return
      if(response.status===202 && result.deferred && result.id) {
        setQueuedAi({organization:draft.organization,id:result.id,source:draft,target:targetVersion,applyResult})
        tell('Запрос в очереди. Готовый ответ можно открыть в этом разделе.')
        return
      }
      applyResult(result)
    } catch (error) {
      if (!controller.signal.aborted) tell(error instanceof SyntaxError ? 'Сервис ИИ недоступен. Проверьте подключение к серверу.' : error.message, true)
    } finally {
      if (!controller.signal.aborted) { request.current = null; setBusy('') }
    }
  }

  async function saveTemplate() {
    if (!setting.layout.includes('{текст}')) return tell('Добавьте {текст} в шаблон.', true)
    if (setting.tag.trim() && (!/^#[\p{L}\p{N}_]+$/u.test(setting.tag.trim()) || !setting.layout.includes('{тег}'))) {
      return tell('Укажите один хештег с # и добавьте {тег} в шаблон.', true)
    }
    setBusy('template')
    try {
      const row=await api('/organizations/'+draft.organization+'/template','PUT',{
        platform:current,scope:templateScope,layout:setting.layout,tag:setting.tag,
        revision:scoped.find(row=>row.platform===current && row.scope===templateScope)?.revision ?? 0
      })
      onTemplateSaved(row)
      setTemplateDraft(null)
      tell('Шаблон сохранён для '+names[current]+'.')
    } catch(error) { tell(error.message,true) }
    finally {setBusy('')}
  }
  const reusableImages=new Map()
  for(const material of materials) {
    if(material.organization===draft.organization && material.id!==post.id && material.image && material.imageAssetId)
      reusableImages.set(material.imageAssetId,material)
  }
  async function reuseImage(id) {
    const source=reusableImages.get(id)
    if(!source) return
    setUploading(true)
    try {
      const original=await api('/assets/'+id)
      if(original.state!=='clean') throw new Error('Для повторного использования оригинал должен пройти проверку.')
      setDraft(previous=>({...previous,image:source.image,imageAssetId:id}))
      tell('Фото прикреплено из материала «'+source.title+'».')
    } catch(error) { tell(error.message,true) }
    finally { setUploading(false) }
  }
  async function upload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const image=await resizeImage(file)
      const asset=await uploadOriginal(file,draft.organization)
      setDraft(previous=>({...previous,image,imageAssetId:asset.id}))
      tell('Оригинал сохранён в карантине организации.')
    }
    catch (error) { tell(error instanceof DOMException ? 'Не удалось открыть изображение.' : error.message, true) }
    finally { setUploading(false) }
  }

  async function submit(event) {
    event.preventDefault()
    if (conflict || !draft.title.trim() || !draft.platforms.length || busy || uploading) return
    if (closing.current) return
    closing.current = true
    setBusy('save')
    try { await persist(draft,false) } catch (error) { tell(error.message,true) } finally { closing.current=false; setBusy('') }
  }

  return (
    <section ref={pageRef} className="post-editor editor-page" aria-labelledby="editor-title">
      <form onSubmit={submit} inert={busy==='workflow' || undefined}>
        <header className="editor-page-header">
          <div className="editor-page-title">
            <button type="button" className="editor-back" onClick={()=>closeEditor()} aria-label="Закрыть редактор"><ArrowLeft size={16} aria-hidden="true"/>Назад</button>
            <h1 tabIndex={-1} id="editor-title">{post.id ? 'Редактировать пост' : 'Новый пост'}</h1>
          </div>
          <button className="primary editor-save" type="submit" disabled={conflict || !draft.title.trim() || !current || Boolean(busy) || uploading || (post.id && !dirty)}>Сохранить</button>
          <div className="editor-current-context">
            <span>{workspace.organizations.find(org=>org.id===draft.organization)?.name}</span>
            <span>{editing==='base'?'Общий текст':'Версия для '+names[current]}</span>
            <span role="status">{saveState || (storage.current.revision?'Сохранено на сервере':'Ещё не сохранено')}</span>
          </div>
        </header>
        <nav className="editor-steps" aria-label="Разделы редактора">
          {sections.map(([id,label,Icon])=><button key={id} type="button" ref={node=>{sectionButtons.current[id]=node}}
            aria-controls={'editor-step-'+id} aria-current={section===id?'step':undefined}
            onClick={()=>goToSection(id)}><Icon size={17} aria-hidden="true"/>{label}</button>)}
        </nav>
        <div className="editor-feedback" role={feedback.error ? 'alert' : 'status'} data-error={feedback.error}>
          {busy ? 'Выполняется операция…' : uploading ? 'Загружаем файл…' : feedback.message}
        </div>
        <div className="editor-work-area" data-section={section}>
          <fieldset className="fields editor-fields" id="editor-step-text" hidden={section!=='text'} disabled={Boolean(busy)}>
            <label className="wide editor-title-field">Заголовок<input {...field('title')} required maxLength={180} placeholder="Тема публикации" /></label>
            <div className="wide text-edit">
              <div className="text-edit-heading">
                <label htmlFor="post-text">Текст поста</label>
                <select aria-label="Редактируемая версия" value={editing==='base'?'base':current} onChange={event=>{
                  const value=event.target.value
                  setEditing(value==='base'?'base':'channel')
                  if(value!=='base')setCurrent(value)
                }}>
                  <option value="base">Общий текст</option>
                  {draft.platforms.map(key=><option key={key} value={key}>Версия для {names[key]}</option>)}
                </select>
              </div>
              <div className="format-bar" aria-label="Форматирование">
                <button type="button" className="icon-button" aria-label="Полужирный" onClick={() => format('**')}><Bold size={15} /></button>
                <button type="button" className="icon-button" aria-label="Курсив" onClick={() => format('_')}><Italic size={15} /></button>
                <button type="button" className="icon-button" aria-label="Добавить пункт списка" onClick={() => format('\n• ', '')}><List size={16} /></button>
              </div>
              <textarea id="post-text" ref={textArea} value={text} onChange={(event) => setText(event.target.value)} rows={6} placeholder="Введите текст публикации" />
            </div>
            <StructureFields key={'structure-'+draft.organization} data={catalog} draft={draft} current={current} updateBody={(body,strictStructure)=>{
              setDraft(prev=>({...prev,body,strictStructure}));setEditing('base')
            }}/>
            <label className="wide">Хештеги<input {...field('hashtags')} placeholder="#природа #экопросвещение" /></label>
            <details className="wide editor-writing-tools"><summary>Инструменты редактуры и ИИ</summary>
              <div className="fields">
            {draft.editorialBrief!==undefined && <label className="wide">Редакционное задание<textarea {...field('editorialBrief')} rows={3} maxLength={4000}/></label>}
            {!draft.date && <details><summary>Развитие идеи</summary><FieldList kind="idea" value={draft.ideaDetails||{}} onChange={v=>update('ideaDetails',v)}/></details>}
            <DisclosurePolicy id={storage.current.id} revision={storage.current.revision} draft={draft} canDecide={workspace.organizations.some(org=>org.id===draft.organization && ['admin','approver'].includes(org.role))}
              onChange={(dataClass,sensitivityFlags)=>setDraft(prev=>({...prev,dataClass,sensitivityFlags}))}/>
            <DeferredAiRequests organization={draft.organization} queued={queuedAi} applyDisabled={queuedAi?.source!==draft || queuedAi?.target!==targetVersion || Boolean(busy)}/>
            {adaptation&&<section className="wide"><h3>Сверка адаптации</h3><p>Проверьте имена, действие, участников, время и смысл по исходнику и подтверждённым фактам.</p>
              <strong>Исходник</strong><pre className="whitespace-pre-wrap">{adaptation.source.body}</pre>
              {(adaptation.source.facts||[]).filter(f=>f.verified).map(f=><p key={f.id}>{f.claim}</p>)}
              {Object.entries(adaptation.versions).map(([k,v])=><div key={k}><strong>{names[k]||k}</strong><pre className="whitespace-pre-wrap">{v}</pre></div>)}
              <button type="button" className="secondary" disabled={draft!==adaptation.source} onClick={()=>{
                setDraft(prev=>({...prev,...adaptation.attribution,hashtags:adaptation.hashtags,versions:{...adaptation.versions,...prev.versions}}));setAdaptation(null)
              }}>Подтверждаю соответствие исходным фактам и смыслу</button>
              <button type="button" onClick={()=>setAdaptation(null)}>Отбросить адаптацию</button></section>}
            {draft.lastEditorialContext?.org===draft.organization && <EditorialContext value={draft.lastEditorialContext}/>}
            {draft.generatedCitations?.length>0 && <details className="wide"><summary>Источники утверждений ИИ</summary>
              <p>Проверьте, подтверждает ли выдержка утверждение. Связи предложены моделью.</p>
              {draft.generatedCitations.map(({quote,sourceId},index)=>{
                const source=draft.sources?.find(item=>item.id===sourceId)
                return <section key={index}><blockquote>{quote}</blockquote>{!draft.body.includes(quote) && <small>Формулировка изменена.</small>}
                  {source?<SourceCitation item={source}/>:<p>Требуется источник.</p>}</section>
              })}</details>}
            {draft.sources?.length>0 && <fieldset className="wide"><legend>Источники для локального ИИ</legend>
              <p>Выберите до восьми выдержек. Модель получит их текст и даты, а также заметку о расхождении, если она есть.</p>
              {draft.sources.map(source=><label key={source.id} className="flex items-start gap-2">
                <input type="checkbox" checked={aiSourceIds.includes(source.id)}
                  disabled={Boolean(busy) || (evidence.length>=8 && !aiSourceIds.includes(source.id))}
                  onChange={event=>{const checked=event.target.checked;setAiSourceIds(previous=>checked?[...previous,source.id]:previous.filter(id=>id!==source.id))}}/>
                <span>{source.date} · {source.excerpt.slice(0,120)}</span>
              </label>)}
            </fieldset>}
            {draft.aiReviews?.[targetVersion]?.org===draft.organization && (!review || review.target!==targetVersion || review.org!==draft.organization) &&
              <button type="button" className="secondary" onClick={()=>setReview(draft.aiReviews[targetVersion])}>Открыть последнюю рецензию этой версии</button>}
            {review && review.org===draft.organization && review.target===targetVersion && <section className="wide" aria-label="Рецензия ИИ">
              <strong>Рецензия ИИ</strong>
              {review.text!==text && <p>Текст изменился после рецензии.</p>}
              {review.findings.length===0 && <p>Модель не предложила замечаний. Проверка фактов остаётся за редактором.</p>}
              {review.findings.map((item,index)=><div className="my-2 rounded border p-2" key={index}>
                <strong>{reviewLevels[item.severity] || reviewLevels.warning}</strong><blockquote>{item.quote}</blockquote><p>{item.comment}</p>{item.replacement && <p>Вариант исправления: {item.replacement}</p>}
                {item.source && <SourceCitation item={review.evidence[item.source-1]}/>}
              </div>)}
              <button type="button" className="secondary" onClick={()=>setReview(null)}>Закрыть рецензию</button>
            </section>}
            {suggestion && <section className="wide" aria-label="Предложенная правка">
              <strong>Исходный фрагмент</strong><p className="whitespace-pre-wrap">{suggestion.original.slice(suggestion.start,suggestion.end)}</p>
              <strong>Вариант ИИ</strong><p className="whitespace-pre-wrap">{suggestion.replacement}</p>
              {canApply ? <button className="secondary" type="button" onClick={()=>{
                setText(text.slice(0,suggestion.start)+suggestion.replacement+text.slice(suggestion.end))
                setDraft(previous=>({...previous,...suggestion.attribution}))
                setSuggestion(null)
              }}>Заменить выделенный фрагмент</button> : <p>Текст или версия изменились. Запросите новую правку.</p>}
              <button className="secondary" type="button" onClick={()=>setSuggestion(null)}>Отбросить вариант</button>
            </section>}

            {internalContext && <label className="wide channel-choice"><input type="checkbox" checked={sendInternalContext} disabled={Boolean(busy)} onChange={event=>setSendInternalContext(event.target.checked)}/>Использовать факты, редакционное задание и шаблоны для локального ИИ</label>}
            <PublicAiPermission checked={externalOrg===draft.organization} blocked={externalBlocked} disabled={Boolean(busy)}
              onChange={value=>setExternalOrg(value?draft.organization:null)}/>
            <div className="wide assistant-actions">
              <button className="secondary" type="button" disabled={!draft.title.trim() || !text.trim() || !current || Boolean(busy)} onClick={()=>assist('review')}>Получить рецензию</button>
              <button className="secondary" type="button" disabled={!draft.title.trim() || !current || Boolean(busy)} onClick={()=>assist('revise')}>Улучшить выделенный фрагмент</button>
              <button type="button" className="secondary" disabled={!draft.title.trim() || !draft.tag || !current} onClick={() => assist('generate')}><Sparkles size={15} />Сгенерировать</button>
              <button type="button" className="secondary" disabled={!draft.title.trim() || !draft.body.trim() || !current} onClick={() => assist('adapt')}>Адаптировать</button>
              <button type="button" className="secondary" disabled={!draft.title.trim() || !current} onClick={() => assist('hashtags')}>Предложить хештеги</button>
              <button type="button" className="secondary" disabled={!draft.body.trim() || !current} onClick={() => {
                update('versions', { ...makeVersions(draft.body), ...draft.versions })
                tell('У каждой выбранной площадки есть своя версия. Готовые тексты сохранены.')
              }}>Применить шаблоны</button>
              {current && draft.versions[current] !== undefined && <button type="button" className="secondary" disabled={!draft.body.trim()} onClick={()=>replaceDialog.current.showModal()}>Пересобрать для {names[current]}</button>}
            </div>
              </div>
            </details>
          </fieldset>
          <fieldset className="fields editor-fields" id="editor-step-media" hidden={section!=='media'} disabled={Boolean(busy)}>
            <h2 className="wide editor-group-title">Изображения и файлы</h2>
            <div className="wide editor-media">
              <label><span className="flex items-center gap-1.5"><ImagePlus size={16} />Изображение</span><input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" disabled={uploading} onChange={upload} /></label>
              {reusableImages.size>0 && <label>Фото из материалов организации
                <select value="" disabled={uploading} onChange={event=>reuseImage(event.target.value)}>
                  <option value="">Выбрать материал</option>
                  {Array.from(reusableImages,([id,material])=><option key={id} value={id}>{material.title}</option>)}
                </select>
              </label>}
              {draft.image && <CoverExport brandColor={brandColor} key={draft.organization} org={draft.organization} admin={workspace.organizations.find(o=>o.id===draft.organization)?.role==='admin'} image={draft.image} title={draft.title}/>}
              {draft.image && <button type="button" className="secondary" disabled={uploading} onClick={() => setDraft(previous=>({...previous,image:'',imageAssetId:null}))}>Убрать изображение</button>}
              {(draft.intakeAssetIds ?? (draft.intakeAssetId?[draft.intakeAssetId]:[])).map((id,index)=><section key={id} aria-label={'Вложение входящей темы '+(index+1)}>
                <strong>Вложение входящей темы {index+1}</strong>
                <OriginalFile id={id} references={draft.imageReferences} channel={current} channelFiles={draft.channelFiles?.[current] ?? []}
                  onAttach={attachChannelFile} disabled={uploading || Boolean(busy)}/>
                <IntakeRecognition id={id} onAppend={value=>setDraft(previous=>({...previous,body:[previous.body,value].filter(Boolean).join('\n\n')}))}/>
              </section>)}
              {draft.imageAssetId && current && <PhotoVariant key={draft.imageAssetId+'/'+current} sourceId={draft.imageAssetId}
                channel={current} files={draft.channelFiles?.[current] ?? []} onAttach={attachChannelFile} disabled={uploading || Boolean(busy)}/>}
              {draft.imageAssetId && <OriginalFile key={draft.imageAssetId} id={draft.imageAssetId} references={draft.imageReferences}/>}
            </div>
            {draft.platforms.length>1 && <label className="wide">Вложения площадки<select value={current || ''} onChange={event=>setCurrent(event.target.value)}>{draft.platforms.map(key=><option key={key} value={key}>{names[key]}</option>)}</select></label>}
            {current && <ChannelFiles savePackageDraft={savePackageDraft} onAttachVariant={attachChannelFile} key={current} draft={draft} platform={current} label={names[current]} upload={uploadOriginal}
              uploading={uploading} setUploading={setUploading} disabled={Boolean(busy)}
              onChange={files=>setDraft(previous=>({...previous,channelFiles:{...previous.channelFiles,[current]:files}}))}/>}
            <VisualProject brand={catalog?.settings.find(s=>s.kind==='profile')?.value} key={'visual-'+draft.organization} draft={draft} update={update} onAttach={attachChannelFile}/>
            <VideoStoryboard scenes={draft.videoStoryboard} update={rows=>update('videoStoryboard',rows)}/>
            <ImageReferences publicSearchSubject={publicSearchSubject} key={'images-'+draft.organization} organization={draft.organization} items={draft.imageReferences ?? []}
              onAttach={current ? file=>attachChannelFile(current,file):undefined} onChange={items=>update('imageReferences',items)}/>
            <h3 className="wide editor-group-title" id="editor-facts" tabIndex={-1}>Факты и источники</h3>
            <IntakeScenario draft={draft} id={storage.current.id} revision={()=>storage.current.revision} save={()=>persist(draft,true)}/>
            <LinkedProductionFacts organization={draft.organization} materialId={post.id} sources={draft.sources ?? []}
              onAttach={source=>setDraft(previous=>({...previous,sources:[...(previous.sources ?? []),source]}))}/>
            <details className="wide"><summary>Редакционные операции</summary>
              <label>Задача<select value={task} onChange={e=>{setTask(e.target.value);setTaskResult(null)}}>{Object.entries(taskLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
              <p>{editorialTasks[task][1]}</p>
              <button type="button" className="secondary" disabled={!draft.title.trim()||Boolean(busy)} onClick={()=>assist(task)}>Подготовить предложение</button>
              {taskResult?.org===draft.organization && taskResult.action===task && <><EditorialContext value={taskResult.context}/>
                {Object.entries(taskResult.sections).map(([heading,value])=><section key={heading}><strong>{heading}</strong><p className="whitespace-pre-wrap">{value}</p>
                  <button type="button" className="secondary" onClick={()=>setDraft(prev=>({...prev,body:[prev.body,value].filter(Boolean).join('\n\n')}))}>Добавить раздел в общий текст</button></section>)}</>}
            </details>
            <EditorialRepeats draft={draft} onExceptions={items=>update('repeatExceptions',items)}/>
            <FactResearch organization={draft.organization} materialId={storage.current.revision?storage.current.id:undefined} publicMaterial={draft.dataClass==='public'}
              facts={draft.facts||[]} onUse={(fact,source)=>setDraft(prev=>{
                if(!prev.facts?.some(f=>f.id===fact.id&&f.claim===fact.claim))return prev
                const current=prev.sources||[],old=current.find(s=>s.url===source.url&&s.excerpt===source.excerpt)
                if(!old&&current.length>=30){tell('Достигнут предел источников карточки.',true);return prev}
                return {...prev,sources:old?current:[...current,source],facts:prev.facts.map(f=>f.id===fact.id?{...f,sourceId:old?.id||source.id,state:'pending',verified:false}:f)}
              })}/>
            <MaterialFacts materials={materials} facts={draft.facts ?? []} sources={draft.sources ?? []} onChange={items=>update('facts',items)}/>
            {post.transferSchedule && <section className="wide"><h4>Условия межведомственной передачи</h4>
              <p>Исходная версия {post.transferSchedule.sourceRevision} · {post.transferSchedule.platforms.map(key=>platforms[key]??key).join(', ')}</p>
              <p>{post.transferSchedule.releaseAt?'Размещение с '+new Date(post.transferSchedule.releaseAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':
                'Ожидается подтверждение исходной публикации. Интервал после неё — '+post.transferSchedule.intervalMinutes+' мин.'}</p>
            </section>}
            {post.archiveOrigin && <p className="wide">Архивная публикация от {post.archiveOrigin.date} · <a href={post.archiveOrigin.url} target="_blank" rel="noreferrer">Открыть оригинал</a></p>}
            <MaterialSources publicSearchSubject={publicSearchSubject} topic={[draft.title,draft.body].filter(Boolean).join(' ').slice(0,500)} key={'sources-'+draft.organization} organization={draft.organization} items={draft.sources ?? []} note={draft.sourceConflict ?? ''}
              onItems={items=>setDraft(previous=>({...previous,sources:items,facts:(previous.facts ?? []).map(fact=>
                fact.sourceId && !items.some(item=>item.id===fact.sourceId)?{...fact,sourceId:'',verified:false}:fact)}))} onNote={note=>update('sourceConflict',note)} resolution={draft.sourceResolution} onResolution={v=>update('sourceResolution',v)}/>
          </fieldset>
          <fieldset className="fields editor-fields" id="editor-step-plan" hidden={section!=='plan'} disabled={Boolean(busy)}>
            <h2 className="wide editor-group-title">Где и когда выйдет пост</h2>
            <label className="wide">Организация<select value={draft.organization} onChange={event=>{
              const organization=event.target.value
              const allowed=workspace.channels.filter(channel=>channel.org_id===organization).map(channel=>channel.platform)
              const selected=draft.platforms.filter(key=>allowed.includes(key))
              const localRubric=workspace.rubrics.find(row=>row.org_id===organization && row.name===draft.tag && row.state==='active')
              const tag=localRubric?.name ?? ''
              setDraft(previous=>({...previous,organization,lastEditorialContext:undefined,platforms:selected,tag,rubricSignature:localRubric?.signature ?? ''}))
              setTemplateScope('')
              if(!selected.includes(current)){setCurrent(selected[0]);setEditing('base')}
            }} disabled={uploading || Boolean(busy) || draft.sources?.some(item=>item.knowledgeRef || item.snapshotId) ||
              Object.values(draft.aiReviews ?? {}).some(record=>record.evidence?.some(item=>item.knowledgeRef || item.snapshotId)) || Object.values(draft.channelFiles ?? {}).some(files=>files.length) || Boolean(draft.imageAssetId) || Boolean(storage.current.revision) || storage.current.pending > 0}>{workspace.organizations.map(o=>[o.id,o.name]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <fieldset className="wide" disabled={uploading}>
              <legend>Площадки</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(channelNames(workspace.channels,draft.organization,platforms)).map(([key, label]) => <label key={key} className="channel-choice">
                  <input type="checkbox" checked={draft.platforms.includes(key)} onChange={() => togglePlatform(key)} />
                  <span className={`platform ${channelNetwork(key)}`}>{label}</span>
                </label>)}
              </div>
              {!draft.platforms.length && <small>Выберите хотя бы одну площадку</small>}
            </fieldset>
            <label>Дата публикации<input {...field('date')} type="date" /><small>Без даты пост попадёт в банк идей</small></label>
            <label>Время (МСК)<input {...field('time')} type="time" disabled={!draft.date} /></label>
            <label>Рубрика<select value={draft.tag} onChange={event=>{const tag=event.target.value; setDraft(previous=>({...previous,tag,rubricSignature:orgRubrics.find(row=>row.name===tag)?.signature || ''}))}}><option value="">Выбрать рубрику</option>{rubrics.map((tag) => <option key={tag}>{tag}</option>)}</select></label>
            <label>Формат материала<select aria-label="Формат материала" {...field('format')}>
              <option value="">Без формата</option>{[...new Set([...materialFormats,draft.format].filter(Boolean))].map(value=><option key={value}>{value}</option>)}
            </select></label>
            <label>Статус<select {...field('status')}>{Object.entries(statuses).filter(([key])=>['draft','review',draft.status].includes(key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label><input type="checkbox" checked={Boolean(draft.planningLocked)} disabled={['ready','published'].includes(post.status)}
              onChange={event=>setDraft(previous=>({...previous,planningLocked:event.target.checked}))}/> Закрепить от автопланирования</label>
            {draft.seriesAssigneeLogin && <p className="wide">Ответственный за выпуск серии · {draft.seriesAssigneeLogin}</p>}
            <details className="wide"><summary>Событие и редакционные сроки</summary>
              <div className="fields">
                <label>Дата события<input {...field('eventDate')} type="date"/></label>
                <label>Срок подготовки<input {...field('preparationDue')} type="date"/></label>
                <label>Срок согласования<input {...field('approvalDue')} type="date"/></label>
              </div>
            </details>
            <details className="wide"><summary>Свои даты и время для каналов</summary>
              {draft.platforms.map(key=>{const schedule=draft.channelSchedule||{},slot=schedule[key]
                return <fieldset key={key}><legend>{names[key]||key}</legend><label>Дата канала<input type="date" value={slot?.date||''} onChange={e=>{
                  const next={...schedule};if(e.target.value)next[key]={date:e.target.value,time:slot?.time||draft.time||'09:00'};else delete next[key];update('channelSchedule',next)
                }}/></label>{slot&&<label>Время канала (МСК)<input type="time" value={slot.time} onChange={e=>{if(e.target.value)update('channelSchedule',{...schedule,[key]:{...slot,time:e.target.value}})}}/></label>}</fieldset>})}
            </details>
          </fieldset>
          <div className="editor-publication-view" id="editor-step-publish" hidden={section!=='publish'}>
          <section className="preview-pane" aria-label="Предпросмотр поста">
            <div className="preview-heading"><h3 id="editor-preview" tabIndex={-1}>Предпросмотр</h3>
              <label>Экран<select value={previewWidth} onChange={e=>setPreviewWidth(e.target.value)}><option value="auto">По панели</option><option value="mobile">360 пикселей</option><option value="desktop">680 пикселей</option></select></label>
              <button type="button" className="icon-button" aria-pressed={templatePanel} aria-label="Настроить шаблоны" onClick={() => setTemplatePanel(!templatePanel)}><Settings2 size={18} /></button>
            </div>
            <div className="preview-tabs" aria-label="Площадка предпросмотра">
              {draft.platforms.map((key) => <button key={key} type="button" className={`platform ${channelNetwork(key)}`} aria-pressed={key === current} disabled={uploading || Boolean(busy)} onClick={() => { setCurrent(key) }}>{names[key]}</button>)}
            </div>
            {current && templatePanel && <fieldset className="template-fields" disabled={Boolean(busy)}>
              <legend>Шаблон для {names[current]}</legend>
              <label>Рубрика<select value={templateScope} onChange={(event) => { setTemplateScope(event.target.value) }}>
                <option value="">Все рубрики</option>{rubrics.map((tag) => <option key={tag}>{tag}</option>)}
              </select></label>
              <label>Обязательный тег<input value={setting.tag} onChange={(event) => setTemplateDraft({ ...setting, tag: event.target.value })} placeholder="#ООПТ" /></label>
              <label>Оформление<textarea rows={5} value={setting.layout} onChange={(event) => setTemplateDraft({ ...setting, layout: event.target.value })} /></label>
              <small>{'{заголовок}, {текст}, {тег}, {хештеги}, {подпись}'}. Для оформления можно использовать полужирный, курсив и переносы строк.</small>
              <button type="button" className="secondary" disabled={workspace.organizations.find(org=>org.id===draft.organization)?.role!=='admin'} onClick={saveTemplate}>Сохранить шаблон</button>
            </fieldset>}
            <div className="preview-window">
            {current ? <article style={{width:previewWidth==='auto'?undefined:previewWidth==='mobile'?360:680,maxWidth:previewWidth==='desktop'?'none':'100%',borderTop:brandColor?'4px solid '+brandColor:undefined}} className={`network-preview preview-${channelNetwork(current)}`}>
              <div className="network-author"><span className="publication-mark" aria-hidden="true"><BookOpen size={18}/></span>
                <div><strong>{draft.organization === 'both' ? 'Пресс-служба' : workspace.organizations.find(org=>org.id===draft.organization)?.name}</strong>
                  <small>{names[current]}</small></div></div>
              {showCommon && <img src={draft.image} alt="Изображение публикации" />}
              {previewFiles.map(file=><PreviewAttachment key={file.id} file={file} common={file.id===draft.imageAssetId} platform={current}/>)}
              <div className="network-copy">
                {!composedPreview && draft.title.trim() && <strong>{draft.title}</strong>}
                <div><FormattedText text={preview || 'Текст публикации появится здесь'} /></div>
                {!composedPreview && draft.rubricSignature && <p>{draft.rubricSignature}</p>}
                {!composedPreview && draft.hashtags && <div className="preview-hashtags">{draft.hashtags}</div>}
              </div>
            </article> : <p>Выберите площадку для предпросмотра.</p>}
            </div>
            {channelNetwork(current) === 'telegram' && telegramMediaCount<=1 && telegramLength > 0 && <p className="length-note">
              {telegramLength <= (telegramCaptionMode ? 1024 : 4096) ? 'Длина ОК для Telegram' : 'Текст длиннее ориентира для Telegram'} · {telegramLength} / {telegramCaptionMode ? '1024 для подписи' : '4096 для сообщения'} <a href={telegramCaptionMode?'https://core.telegram.org/bots/api#sending-files':'https://core.telegram.org/bots/api#sendmessage'} target="_blank" rel="noreferrer">по Bot API</a>
            </p>}
            {channelNetwork(current)==='telegram' && telegramMediaCount>1 && <details>
              <summary>Подписи вложений Telegram · {telegramMediaCount}</summary>
              {telegramMediaCount>10 && <p>В одну группу Telegram можно включить до 10 вложений.</p>}
              <ol>{(draft.image && !draft.imageAssetId?[{name:'Общее изображение'},...telegramFiles]:telegramFiles).map((file,index)=>{
                const caption=telegramCaption(index===0?publicationText(draft,channelNetwork(current)==='telegram'?current:'telegram'):'',file.caption)
                const length=Array.from(plainText(caption)).length
                return <li key={file.id ?? 'common'} className="my-2">
                  <strong>{index+1}. {file.name || 'Общее изображение'}</strong>
                  {caption && <p className="whitespace-pre-wrap"><FormattedText text={caption}/></p>}
                  {caption && <button type="button" className="secondary" onClick={()=>copyForPublication(caption,false)}>
                    Скопировать подпись {index+1}</button>}
                  <small>{length} / 1024{length>1024?' · Сократите подпись':''}</small>
                </li>
              })}</ol>
            </details>}
          </section>
          <section className="editor-publish-actions" aria-label="Размещение и проверка поста">
            {current && <section className="manual-publication" aria-labelledby="manual-publication-title">
              <h4 id="manual-publication-title" tabIndex={-1}>Ручная публикация</h4>
              <div className="preview-copy-actions" role="group" aria-label={'Копирование для '+names[current]}>
              <button type="button" aria-label={'Скопировать текст для '+names[current]} disabled={!copyText.trim()} onClick={()=>copyForPublication(copyText,false)}>
                <Copy size={15} aria-hidden="true"/>Скопировать текст</button>
              <button type="button" aria-label={'Скопировать с оформлением для '+names[current]} disabled={!copyText.trim()} onClick={()=>copyForPublication(copyText,true)}>С оформлением</button>
              </div>
              <ChannelPackage key={current} draft={draft} platform={current} label={names[current]} savePackageDraft={savePackageDraft} disabled={Boolean(busy) || uploading}/>
              {personalDraft && <button type="button" className="primary" disabled={!draft.title.trim() || !current || conflict || needsLogin || uploading || Boolean(busy)}
                onClick={()=>workflow({kind:'mark_ready'})}>Отметить готовым к размещению</button>}
              {canApprove && post.id && ['ready','published'].includes(post.status) && post.platforms.some(key=>
                workspace.channels.some(ch=>ch.org_id===post.organization && ch.platform===key && !post.placed?.includes(ch.id))) &&
                <p>Опубликуйте текст в канале, затем подтвердите размещение.</p>}
              {canApprove && ['ready','published'].includes(post.status) && workspace.channels.filter(channel=>channel.org_id===post.organization && post.platforms.includes(channel.platform)).map(channel=>
                <ManualPlacement key={channel.id} channel={channel} placed={post.placed?.includes(channel.id)}
                  disabled={dirty || uploading || Boolean(busy)} workflow={workflow} primary={channel.platform===current}/>)}
            </section>}
            {current && <PreviewChecks post={post} dirty={dirty} draft={draft} platform={current} data={catalog} rubric={orgRubrics.find(r=>r.name===draft.tag)?.details}/>}
            <MaterialPreparation draft={draft} update={update}/>
            {post.id && <section className="mt-4 grid gap-2" aria-label="Согласование и размещение">
              {(personalDraft || (canApprove && post.status==='review')) && post.sourceConflict?.trim() && <p className="whitespace-pre-wrap text-amber-800">
                <strong>Редактор отметил расхождение в сохранённой версии</strong><br/>{post.sourceConflict}
              </p>}
              {(personalDraft || (canApprove && post.status==='review')) && <FactSummary material={post} title="Факты сохранённой версии"/>}
              {canApprove && post.status==='review' && <button type="button" className="secondary" disabled={dirty || uploading || Boolean(busy)} onClick={()=>workflow({kind:'approve'})}>Согласовать сохранённую версию</button>}
              {canApprove && post.status==='review' && <details><summary>Вернуть на доработку</summary>
                <AssignmentFields optional org={post.organization} assignee={assignee} due={due} onAssignee={setAssignee} onDue={setDue}/>
                <label>Замечание редактору<textarea maxLength={2000} value={returnReason} onChange={event=>setReturnReason(event.target.value)}/></label>
                <button type="button" className="secondary" disabled={dirty || uploading || Boolean(busy) || !returnReason.trim() || Boolean(assignee && !due)} onClick={()=>workflow({kind:'return',reason:returnReason,...(assignee?{assignment:{assignee,due}}:{})})}>Подтвердить возврат</button>
              </details>}
              {canApprove && <PostDeliveries post={post} channels={workspace.channels} disabled={dirty || uploading || Boolean(busy)}/>}
              {revisionTask && <RevisionTask key={revisionTask.revision} task={revisionTask} org={post.organization} canApprove={canApprove}/>}
              <PlacementStatistics key={'statistics-'+post.id} post={post}/>
              <PlacementEdits key={'placement-edits-'+post.id} post={post} canApprove={canApprove}/>
              <TextEditions key={'text-editions-'+post.id} id={post.id} draft={draft} onRestore={snapshot=>setDraft(value=>({...value,...snapshot,versions:Object.fromEntries(Object.entries(snapshot.versions||{}).filter(([p])=>value.platforms.includes(p)))}))}/>
              <WorkflowHistory post={post}/>
              {dirty && ['ready','review','published'].includes(post.status) && <small>Сохраните правки для проверки новой версии.</small>}
            </section>}
          </section>
          </div>
          {section!=='publish' && <aside className="editor-summary" aria-label="План публикации">
            <h2>План публикации</h2>
            <dl><div><dt>Организация</dt><dd>{workspace.organizations.find(org=>org.id===draft.organization)?.name}</dd></div>
              <div><dt>Площадки</dt><dd>{draft.platforms.map(key=>names[key]).join(', ') || 'Выберите площадку'}</dd></div>
              <div><dt>Дата</dt><dd>{draft.date ? new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',year:'numeric'}).format(new Date(draft.date+'T12:00:00'))+(draft.time?' · '+draft.time+' МСК':'') : 'Без даты · в банке идей'}</dd></div>
              <div><dt>Статус</dt><dd>{statuses[draft.status] || draft.status}</dd></div></dl>
            <button className="editor-next" type="button" onClick={()=>goToSection(section==='plan'?'publish':'plan',true)}>{section==='plan'?'Проверить публикацию':'Настроить размещение'}<ArrowRight size={15} aria-hidden="true"/></button>
            {storage.current.revision && canMove?.(storage.current.material) && <a className="editor-next" href={'#calendar/move/'+encodeURIComponent(storage.current.id)+'/'+storage.current.revision}>Перенести публикацию</a>}
          </aside>}
        </div>
        {recoveryUnavailable && <p role="alert">Браузер не смог сохранить копию правок для восстановления. Оставьте вкладку открытой до сохранения на сервере.</p>}
        {needsLogin && <section ref={discardPrompt || conflict?undefined:attention} className="fields" aria-label="Продление сессии">
          <p className="wide">Сессия завершена. Войдите как {workspace.user.login}, чтобы сохранить открытый текст.</p>
          <label>Пароль для продолжения<input type="password" ref={passwordInput} autoComplete="current-password"
            onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(!busy)resumeSession()}}}/></label>
          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={resumeSession}>Продолжить сохранение</button>
        </section>}
        {conflict && <section ref={discardPrompt?undefined:attention} className="fields" aria-label="Конфликт версий">
          <p className="wide">На сервере появилась более новая версия. Можно сохранить текущий текст отдельным черновиком.</p>
          <button type="button" className="secondary" disabled={Boolean(busy) || !draft.title.trim() || !draft.platforms.length}
            onClick={async () => {
              setBusy('copy')
              try {
                await onSave({ ...draft, id:crypto.randomUUID(), revision:undefined, status:'draft', placed:[], date:'', time:'' })
                writeRecovery(workspace.user.id, null)
              } catch (error) { tell(error.message,true) } finally { setBusy('') }
            }}>Сохранить отдельную копию</button>
        </section>}
        {discardPrompt && <section ref={attention} className="fields" aria-label="Несохранённые изменения">
          <p className="wide">Текущие изменения не сохранены. Закрыть редактор?</p>
          <button className="secondary" type="button" onClick={() => {
            setDiscardPrompt(false)
            if (lastEditorControl.current?.isConnected) lastEditorControl.current.focus()
          }}>Продолжить правку</button>
          <button className="delete" type="button" onClick={()=>{writeRecovery(workspace.user.id, null);(pendingExit.current ?? onClose)()}}>Закрыть без сохранения</button>
        </section>}
        <footer>

          {storage.current.revision && <button className="delete" type="button" disabled={Boolean(busy)} onClick={async () => {
            if(!confirmDelete) return setConfirmDelete(true)
            closing.current=true
            setBusy('delete')
            try { await storage.current.tail; await onDelete(storage.current.id,storage.current.revision); writeRecovery(workspace.user.id, null) }
            catch(error) { closing.current=false; setBusy(''); setConfirmDelete(false); setFeedback({error:true,message:error.message}) }
          }}>
            {confirmDelete ? 'Подтвердить удаление' : 'Удалить пост'}
          </button>}

        </footer>
      </form>
      <dialog ref={replaceDialog} onCancel={event=>event.stopPropagation()} className="replace-channel-dialog" aria-labelledby="replace-channel-title">
        <h3 id="replace-channel-title">Заменить текст для {names[current]}?</h3>
        <p>Текущая версия канала будет заменена общим текстом с применением шаблона.</p>
        <div><button type="button" className="secondary" onClick={()=>replaceDialog.current.close()}>Оставить текущий</button>
          <button type="button" className="primary" onClick={()=>{
            update('versions',{...draft.versions,[current]:makeVersions(draft.body)[current]})
            replaceDialog.current.close()
            tell('Версия для '+names[current]+' обновлена.')
          }}>Заменить текст</button></div>
      </dialog>
    </section>
  )
}

















