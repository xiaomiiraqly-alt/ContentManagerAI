import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ChevronRight} from 'lucide-react'
import {api} from './Access'
import {channelLabel,platforms} from './calendar'
import {channelNetwork} from './channel-address'
import {ArchiveOriginals} from './ArchiveOriginals'
import {attachArchiveOriginals} from './archive-originals'
import {uploadOriginal as uploadArchiveOriginal} from './original-upload'
import {ArchivePractice} from './ArchivePractice'
import {ArchiveImports} from './ArchiveImports'
import {SocialArchive} from './SocialArchive'
import {archiveFile} from './archive-formats'
import {findStyleExamples} from './style-examples'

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
  useEffect(()=>{run()},[path])
  return <section><h4>Правила стиля из публикации</h4>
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
        : org.isOwner ? ['approved','rejected'].map(decision=><button key={decision} className="secondary" disabled={busy}
          onClick={()=>run(()=>api(path+'/'+row.id,'POST',{decision}))}>{decision==='approved'?'Принять правило':'Отклонить'}</button>)
        : <small>Ожидает решения</small>}
    </div>)}
    <span role="status">{error}</span>
  </section>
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
  return <section className="archive-tool"><h3>Стиль канала</h3>
    <form onSubmit={analyze}><label>Канал для анализа<select name="channel" disabled={busy} onChange={()=>{setProfile(null);setError('')}}>
      {channels.filter(channel=>channel.org_id===org.id).map(channel=><option key={channel.id} value={channel.id}>{channelLabel(channel)}</option>)}
    </select></label>
    <button className="secondary" disabled={busy || !channels.length}>{busy?'Анализ…':'Проанализировать последние 100 публикаций'}</button></form>
    {error && <p role="alert">{error}</p>}
    {profile && <div><p>{profile.sample?'Проанализировано публикаций: '+profile.sample+'.':'В архиве этого канала пока нет публикаций для анализа.'}</p>
      {profile.sample>0 && !profile.groups.length && <p>В этой выборке распознаваемые приёмы не встретились.</p>}
      {profile.groups.map(group=><details key={group.rule}><summary>{group.rule} · {group.count} из {profile.sample}</summary>
        {group.examples.map(item=><blockquote key={item.externalId} className="my-2 whitespace-pre-wrap border-l-2 pl-2">
          {item.quote} <a href={item.url} target="_blank" rel="noreferrer">Публикация {item.externalId}</a>
        </blockquote>)}</details>)}
    </div>}
  </section>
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
  return <section><h4>Черновик из этой публикации</h4>
    <form className="fields" onSubmit={submit}><label>Заголовок нового материала<input name="title" defaultValue={row.original_text.split('\n')[0].slice(0,180)} required maxLength={180}/></label>
      <label>Новая дата публикации<input type="date" name="date" required/></label>
      <button className="secondary" disabled={busy}>Создать черновик из архива</button></form>
    <p role="status">{message}</p></section>
}

const stamp=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'})
const titleOf=row=>row.original_text?.trim().split('\n')[0]?.slice(0,140)||('Публикация '+row.external_id)
const monthNames=Array.from({length:12},(_,i)=>new Intl.DateTimeFormat('ru',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2000,i,1))))

function ArchiveRecord({org,row,path,editable,onBack,onReuse}){
  const [tool,setTool]=useState('text')
  return <article className="archive-record">
    <button type="button" className="settings-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/>К найденным публикациям</button>
    <h3>{titleOf(row)}</h3><p>{platforms[row.platform] || row.platform} · {stamp.format(new Date(row.published_at))} МСК · ID {row.external_id}</p>
    <nav className="catalog-actions" aria-label="Действия с архивной публикацией">{[
      ['text','Содержание'],['files','Оригиналы'],...(editable?[['draft','В черновик']]:[]),['style','Правила стиля']
    ].map(([id,label])=><button type="button" className="secondary" key={id} aria-pressed={tool===id} onClick={()=>setTool(id)}>{label}</button>)}</nav>
    {tool==='files' && <ArchiveOriginals path={path+'/'+row.id+'/originals'} org={org.id} editable={editable}/>}
    {tool==='draft' && <ArchiveReuse org={org} row={row} onReuse={onReuse}/>}
    {tool==='style' && <StyleProposals org={org} source={row.id} original={row.original_text}/>}
    {tool==='text' && <div>
      <p className="whitespace-pre-wrap">{row.original_text}</p>
      {row.metadata?.rubric && <p>Рубрика: {row.metadata.rubric}</p>}
      {row.metadata?.hashtags?.length>0 && <p>{row.metadata.hashtags.join(' ')}</p>}
      {row.metadata?.media?.map(url=><a key={url} href={url} target="_blank" rel="noreferrer">Исходное вложение · {url}</a>)}
      {row.metadata?.attachments?.map((item,i)=><p key={i}>{item.kind} · {item.name??item.path??'Вложение'}</p>)}
      {Object.entries(row.metadata?.statistics??{}).map(([key,n])=><p key={key}>{key}: {n}</p>)}
      {row.source_url && <a href={row.source_url} target="_blank" rel="noreferrer">Открыть оригинал</a>}
    </div>}
  </article>
}

export function PublicationArchive({org,channels,onReuse}) {
  const [rows,setRows]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [view,setView]=useState('list'),[selected,setSelected]=useState(null)
  const [source,setSource]=useState('file'),[submitted,setSubmitted]=useState(0)
  const [readError,setReadError]=useState('')
  const available=channels.filter(c=>c.org_id===org.id)
  const editable=['editor','approver','admin'].includes(org.role)
  const social=available.some(c=>['vk','max'].includes(channelNetwork(c.platform)))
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
    setLoading(true);setReadError('')
    try {
      const page=await api(path+'?'+params)
      if(current!==sequence.current) return
      setRows(previous=>append?[...previous,...page]:page)
      setApplied(term)
      setMonth(season)
      setMore(page.length===50)
    } catch(error) {if(current===sequence.current) setReadError(error.message)}
    finally {if(current===sequence.current) setLoading(false)}
  }
  useEffect(()=>{load('',false,'');return ()=>{sequence.current++}},[path])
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
  function show(id){
    setView(id);setSelected(null);setMessage('')
  }
  return <div className="publication-archive">
    <nav className="catalog-navigation" aria-label="Разделы архива">
      {[['list','Публикации'],...(editable?[['add','Добавить запись'],['import','Импорт']]:[]),['analysis','Анализ']].map(([id,label])=>
        <button key={id} type="button" aria-pressed={view===id} disabled={busy} onClick={()=>show(id)}>{label}</button>)}
    </nav>
    {message && <p role="status">{message}</p>}
    {view==='list' && (selected?<ArchiveRecord key={selected.id} org={org} row={selected} path={path} editable={editable} onBack={()=>setSelected(null)} onReuse={onReuse}/>:<>
      <form className="archive-search" onSubmit={event=>{event.preventDefault();load(query.trim())}}>
        <label>Найти в архиве<input type="search" value={query} maxLength={250} placeholder="Текст, ссылка или ID"
          onChange={event=>setQuery(event.target.value)} /></label>
        <label>Месяц исходной публикации<select value={month} onChange={event=>load(applied,false,event.target.value)}>
          <option value="">Любой месяц</option>{monthNames.map((name,i)=><option key={name} value={i+1}>{name}</option>)}</select></label>
        <button className="secondary" disabled={loading}>Найти</button>
        {(applied||month) && <button className="secondary" type="button" onClick={()=>{setQuery('');load('',false,'')}}>Сбросить фильтры</button>}
      </form>
      {readError && <p role="alert">{readError} <button type="button" className="secondary" onClick={()=>load(query.trim())}>Повторить</button></p>}
      {loading && <p role="status">Загрузка публикаций…</p>}
      {rows?.length===0 && <div className="catalog-empty"><p>{applied||month?'Совпадений в архиве нет.':'Архив организации пока пуст.'}</p>
        {editable && !applied && !month && <button type="button" className="secondary" onClick={()=>show('import')}>Импортировать публикации</button>}</div>}
      {rows?.length>0 && <ul className="archive-list">{rows.map(row=><li key={row.id}><button type="button" onClick={()=>setSelected(row)}>
        <span><strong>{titleOf(row)}</strong><small>{platforms[row.platform] || row.platform} · {stamp.format(new Date(row.published_at))} МСК · {row.external_id}</small></span>
        <ChevronRight size={18} aria-hidden="true"/>
      </button></li>)}</ul>}
      {more && <button className="secondary" disabled={loading} onClick={()=>load(applied,true)}>Показать более ранние публикации</button>}
    </>)}
    {editable && <div hidden={view!=='add'} className="archive-tool"><h3>Добавить одну публикацию</h3>
      <form onSubmit={submit}><fieldset disabled={busy || !available.length} className="catalog-form">
        <label>Канал архива<select name="channel" required>{available.map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select></label>
        <label>Идентификатор публикации<input name="externalId" required maxLength={250}/></label>
        <label>Ссылка на публикацию<input name="url" type="url" required maxLength={2048}/></label>
        <label>Дата публикации по Москве<input name="publishedAt" type="datetime-local" required/></label>
        <label className="catalog-wide">Исходный текст<textarea name="text" required rows={4} maxLength={50000}/></label>
        <button className="primary">Добавить в архив</button>
      </fieldset></form>{!available.length && <p>Сначала добавьте канал в настройках организации.</p>}
    </div>}
    {editable && <section hidden={view!=='import'} className="archive-tool">
      <h3>Импорт публикаций</h3>
      {social && <label className="archive-source">Источник импорта<select value={source} disabled={busy} onChange={e=>{setSource(e.target.value);setMessage('')}}>
        <option value="file">Файл выгрузки</option><option value="channel">Канал VK или Макс</option>
      </select></label>}
      <div hidden={source!=='file'}><p>Выберите канал и файл выгрузки до 30 МБ. За один раз можно загрузить до 10 000 записей.</p>
        <form onSubmit={importFile}><fieldset disabled={busy || !available.length} className="catalog-form">
          <label>Канал импорта<select name="channel" required>{available.map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select></label>
          <label>Файл архива<input type="file" name="archive" accept=".json,.csv,.tsv,.html,.htm,.txt" onChange={()=>{importAttempt.current=null}} required/></label>
          <label className="catalog-wide">Папка оригиналов Telegram Desktop (необязательно)<input type="file" name="mediaDirectory" webkitdirectory="" multiple/></label>
          <button className="primary">Импортировать публикации</button>
        </fieldset></form>
        {!available.length && <p>Сначала добавьте канал в настройках организации.</p>}
        <details className="archive-help"><summary>Поддерживаемые форматы и пример файла</summary>
          <p>Для Telegram подойдёт JSON-выгрузка одного канала из Telegram Desktop. Для вложений выберите также папку выгрузки.</p>
          <p>В CSV и TSV нужны колонки externalId, publishedAt, url, text. В TXT укажите ID, дату ISO, ссылку и текст на отдельных строках, между записями поставьте строку ---. В HTML используйте article[data-id] с time[datetime], ссылкой и элементом [data-text].</p>
          <p>Пример массива для JSON</p><pre className="overflow-auto">{JSON.stringify([{externalId:'123',url:'https://example.org/post/123',text:'Исходный текст',publishedAt:'2026-12-01T10:00:00+03:00'}],null,2)}</pre>
        </details>
        {view==='import' && source==='file' && <ArchiveImports path={path+'/import-jobs'} submitted={submitted} onArchiveChanged={()=>load()}/>}
      </div>
      {view==='import' && source==='channel' && <SocialArchive channels={available} path={path} onSaved={()=>load()}/>}
    </section>}
    {view==='analysis' && <div className="archive-analysis"><ChannelStyleProfile org={org} channels={available}/><ArchivePractice org={org}/></div>}
  </div>
}
