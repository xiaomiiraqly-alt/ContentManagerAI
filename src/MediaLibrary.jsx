import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useState} from 'react'
import {ArrowLeft,ChevronRight,FileUp} from 'lucide-react'
import {api} from './Access'
import {AssetPolicy} from './DisclosurePolicy'
import {AssetRights} from './AssetRights'
import {uploadOriginal,originalSizeHint} from './original-upload'
import {YandexDisk} from './YandexDisk'

const states={clean:'Проверен',quarantine:'В карантине',rejected:'Отклонён'}
const kinds={attached:'Добавлен',removed:'Убран',approved:'В согласованной версии',existing:'При переносе каталога'}
const origins={generated:'ИИ-иллюстрация',documentary:'Документальное фото',external:'Внешний источник',unspecified:'Не указано'}
const initialFilters={origin:'',q:'',folder:'',tag:'',collection:''}
const stamp=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'})

function useCatalogPage(path,revision=0){
  const [response,setResponse]=useState(null)
  useEffect(()=>{
    if(!path)return
    let live=true
    api(path).then(data=>{if(live)setResponse({path,revision,data})}).catch(error=>{if(live)setResponse({path,revision,error:error.message})})
    return ()=>{live=false}
  },[path,revision])
  return response?.path===path && response.revision===revision?response:{}
}
function Pages({page,setPage,more}){
  if(!page && !more)return null
  return <nav aria-label="Страницы"><button type="button" className="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
    <span> Страница {page+1} </span><button type="button" className="secondary" disabled={!more} onClick={()=>setPage(page+1)}>Далее</button></nav>
}

function ImagePreview({id}){
  const [result,setResult]=useState(null)
  useEffect(()=>{
    const controller=new AbortController()
    let url
    async function load(){
      const response=await fetch('/api/assets/'+id+'/download',{signal:controller.signal})
      if(!response.ok)throw Error('Файл недоступен для просмотра.')
      const data=await response.blob()
      const bytes=new Uint8Array(await data.slice(0,12).arrayBuffer())
      const magic=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
      const mime=magic.startsWith('89504e470d0a1a0a')?'image/png':magic.startsWith('ffd8ff')?'image/jpeg':
        (magic.startsWith('52494646') && magic.slice(16)==='57454250')?'image/webp':''
      if(!mime)throw Error('Для этого формата доступна загрузка оригинала.')
      if(!controller.signal.aborted){
        url=URL.createObjectURL(data.slice(0,data.size,mime))
        setResult({url})
      }
    }
    load().catch(e=>{if(!controller.signal.aborted)setResult({error:e.message})})
    return ()=>{controller.abort();if(url)URL.revokeObjectURL(url)}
  },[id])
  return result?.url?<img src={result.url} alt="Предпросмотр оригинала" className="max-h-72 max-w-full object-contain"/>:
    <p role="status">{result?.error ?? 'Загружаем изображение…'}</p>
}

function AssetPreview({asset}){
  const endpoint='/api/assets/'+asset.id+'/preview',document=/\.(pdf|docx|xlsx|txt|html?)$/i.test(asset.name)
  const {data,error}=useCatalogPage(document?endpoint.slice(4):null)
  if(document)return <pre className="whitespace-pre-wrap">{error || data?.text || 'Загружаем страницы…'}</pre>
  if(/\.(mp4|m4v|mov)$/i.test(asset.name))return <video controls preload="metadata" className="max-w-full" src={endpoint}/>
  if(/\.(ogg|opus|mp3|wav)$/i.test(asset.name))return <audio controls preload="metadata" src={endpoint}/>
  return <ImagePreview id={asset.id}/>
}

function Details({asset,base,editable,refresh,onMaterial,onSelect}){
  const [folder,setFolder]=useState(asset.folder)
  const [tags,setTags]=useState(asset.tags.join('\n')),[collections,setCollections]=useState(asset.collections.join('\n'))
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const [page,setPage]=useState(0),[history,setHistory]=useState(false),[preview,setPreview]=useState(false)
  const uses=useCatalogPage(history?base+'/'+asset.id+'/uses?page='+page:null)
  const labels=text=>text.split('\n').map(row=>row.trim()).filter(Boolean)
  async function store(event){
    event.preventDefault();setBusy(true);setMessage('')
    try{
      await api(base+'/'+asset.id,'PUT',{revision:asset.revision,folder,tags:labels(tags),collections:labels(collections)})
      refresh('Сведения о файле сохранены.')
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  return <section aria-label={'Сведения о файле '+asset.name}>
    {asset.state==='clean' && <div className="flex flex-wrap gap-2">
      <a className="secondary" href={'/api/assets/'+asset.id+'/download'} download>Скачать оригинал</a>
      {(/\.(mp4|m4v|mov|ogg|opus|mp3|wav)$/i.test(asset.name) || asset.bytes<=20*1024*1024 && /\.(png|jpe?g|webp|pdf|docx|xlsx|txt|html?)$/i.test(asset.name)) &&
        <button type="button" className="secondary" onClick={()=>setPreview(!preview)}>{preview?'Скрыть предпросмотр':'Открыть предпросмотр'}</button>}
      {onSelect && <button type="button" className="secondary" onClick={()=>onSelect(asset)}>Выбрать оригинал</button>}
    </div>}
    {preview && <AssetPreview asset={asset}/>}
    <form onSubmit={store}><fieldset className="fields" disabled={!editable || busy}>
      <label>Папка<input value={folder} onChange={e=>setFolder(e.target.value)} maxLength={180}/></label>
      <label>Коллекции, по одной в строке<textarea rows={2} value={collections} onChange={e=>setCollections(e.target.value)}/></label>
      <label>Теги, по одному в строке<textarea rows={2} value={tags} onChange={e=>setTags(e.target.value)}/></label>
      {editable && <button className="secondary">Сохранить сведения каталога</button>}
    </fieldset></form>
    {message && <p role="alert">{message}</p>}
    <AssetRights id={asset.id}/><AssetPolicy id={asset.id}/>
    {editable && asset.state==='clean' && ['external','unspecified'].includes(asset.origin) &&
      <button type="button" className="secondary" onClick={async()=>{try{await api(base+'/'+asset.id+'/generated','POST',{});refresh('Происхождение файла обновлено.')}catch(e){setMessage(e.message)}}}>Пометить оригинал как ИИ-иллюстрацию</button>}
    {editable && asset.state==='clean' && ['external','unspecified'].includes(asset.origin) &&
      <button type="button" className="secondary" onClick={async()=>{try{await api(base+'/'+asset.id+'/documentary','POST',{});refresh('Документальное происхождение подтверждено.')}catch(e){setMessage(e.message)}}}>Подтверждаю документальное происхождение оригинала</button>}
    <details onToggle={e=>setHistory(e.currentTarget.open)}><summary>История использования</summary>
      {history && (uses.error?<p role="alert">{uses.error}</p>:!uses.data?<p role="status">Загрузка…</p>:<>
        {uses.data.rows.length===0?<p>Файл пока не прикреплён к материалам.</p>:<ul>{uses.data.rows.map(item=><li key={[item.materialId,item.revision,item.kind].join('/')}>
          {item.accessible && onMaterial?<OpenMaterialButton className="secondary" id={item.materialId} onOpen={onMaterial}>{item.title}</OpenMaterialButton>:item.title}
          {' · '+kinds[item.kind]+' · версия '+item.revision}
          {item.recordedAt && ' · '+stamp.format(new Date(item.recordedAt))+' МСК'}
        </li>)}</ul>}
        <Pages page={page} setPage={setPage} more={uses.data.hasMore}/>
      </>)}
    </details>
  </section>
}

function Catalog({org,onMaterial,onSelect,fileId}){
  const [filters,setFilters]=useState(initialFilters),[draft,setDraft]=useState(initialFilters)
  const [page,setPage]=useState(0),[revision,setRevision]=useState(0)
  const [fileNotice,setFileNotice]=useState('')
  const [uploading,setUploading]=useState(false),[message,setMessage]=useState('')
  const base='/organizations/'+encodeURIComponent(org)+'/media-library'
  const query=new URLSearchParams({page})
  for(const [field,value] of Object.entries(filters))if(value)query.set(field,value)
  const filtered=Object.values(filters).some(Boolean)
  const {data,error}=useCatalogPage(!fileId?base+'?'+query:null,revision)
  const file=useCatalogPage(fileId?base+'/'+encodeURIComponent(fileId):null,revision)
  useEffect(()=>{setFileNotice('')},[fileId])
  function refresh(){setRevision(n=>n+1)}
  async function upload(e){
    const file=e.target.files?.[0]
    if(!file)return
    e.target.value='';setUploading(true)
    try{
      await uploadOriginal(file,org,setMessage)
      setMessage('Оригинал загружен. Скачивание доступно после проверки.')
      setPage(0);refresh()
    }catch(e){setMessage(e.message)}finally{setUploading(false)}
  }
  if(fileId)return <div className="resource-file-page">
    <a className="settings-back" href="#media"><ArrowLeft size={16} aria-hidden="true"/>К списку файлов</a>
    <h1>{file.data?.asset.name || 'Сведения о файле'}</h1>
    {fileNotice && <p role="status">{fileNotice}</p>}
    {file.error?<p role="alert">{file.error}</p>:!file.data?<p role="status">Загрузка файла…</p>:<>
      <p className="file-meta">{states[file.data.asset.state]} · {origins[file.data.asset.origin]} · {(file.data.asset.bytes/1024/1024).toLocaleString('ru-RU',{maximumFractionDigits:2})} МБ</p>
      <Details key={fileId} asset={file.data.asset} base={base} editable={file.data.editable}
        refresh={message=>{setFileNotice(message);refresh()}} onSelect={onSelect} onMaterial={onMaterial}/>
    </>}
  </div>
  return <section className="media-catalog" aria-label="Файлы организации">
    <div className="media-catalog-tools"><form className="media-search" onSubmit={e=>{e.preventDefault();setPage(0);setFilters({...draft})}}>
      <label>Название файла<input type="search" value={draft.q} maxLength={200} onChange={e=>setDraft({...draft,q:e.target.value})}/></label>
      <button className="primary">Найти файлы</button>
      <details><summary>Фильтры файлов</summary><div className="fields">
      {Object.entries({folder:'Папка',collection:'Коллекция',tag:'Тег'}).map(([field,label])=>
        <label key={field}>{label}<input value={draft[field]} maxLength={field==='folder'?180:80}
          onChange={e=>setDraft({...draft,[field]:e.target.value})}/></label>)}
      <label>Происхождение<select value={draft.origin} onChange={e=>setDraft({...draft,origin:e.target.value})}><option value="">Любое</option>{Object.entries(origins).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
      <button className="secondary">Применить фильтры</button></div></details>
      {filtered && <button type="button" className="secondary" onClick={()=>{setDraft(initialFilters);setFilters(initialFilters);setPage(0)}}>Сбросить поиск и фильтры</button>}
    </form>
    {(data?.editable || uploading) && <label className="catalog-upload"><span><FileUp size={17} aria-hidden="true"/>Загрузить оригинал</span><input type="file" disabled={uploading} onChange={upload}/><small>{originalSizeHint}</small></label>}</div>
    <YandexDisk base={base+'/yandex-disk'} org={org} onImported={()=>{setPage(0);refresh()}}/>
    <div className="catalog-list-heading"><h2>Файлы</h2><button type="button" className="secondary" onClick={refresh}>Обновить список</button></div>
    {message && <p role="status">{message}</p>}
    {error?<p role="alert">{error}</p>:!data?<p role="status">Загрузка…</p>:<>
      {!data.rows.length && <p>{filtered?'По этим условиям файлы не найдены.':'В медиатеке пока нет файлов.'}</p>}
      <ul className="catalog-files">{data.rows.map(asset=><li key={asset.id}>
        <a className="catalog-file" aria-label={asset.name} href={'#media/file/'+encodeURIComponent(org)+'/'+encodeURIComponent(asset.id)}>
          <span aria-hidden="true" className="file-extension">{asset.name.includes('.')?asset.name.split('.').at(-1).slice(0,6).toUpperCase():'Файл'}</span>
          <span className="catalog-file-name"><strong>{asset.name}</strong><small>{origins[asset.origin]}</small></span>
          <span className="catalog-file-info">{states[asset.state]} · {(asset.bytes/1024/1024).toLocaleString('ru-RU',{maximumFractionDigits:2})} МБ</span>
          <ChevronRight className="catalog-file-open" size={16} aria-hidden="true"/>
        </a>
      </li>)}</ul>
      <Pages page={page} setPage={setPage} more={data.hasMore}/>
    </>}
  </section>
}

export function MediaLibrary({organization,organizations,onMaterial,onSelect,section='#media'}){
  const [choice,setChoice]=useState('')
  const [,task,fileOrg,fileId]=section.split('/')
  const detail=task==='file' && !!fileId
  const requestedOrg=detail?fileOrg:choice
  const org=organization==='all'?(organizations.some(o=>o.id===requestedOrg)?requestedOrg:detail?null:organizations[0]?.id):(!detail||fileOrg===organization)?organization:null
  useEffect(()=>{if(detail && org)setChoice(org)},[detail,org])
  return <main className="shell page resource-page">{!detail && <h1>Медиатека</h1>}
    {!detail && organization==='all' && <label className="planning-scope">Организация медиатеки<select value={org ?? ''} onChange={e=>setChoice(e.target.value)}>
      {organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
    {org?<Catalog key={org} org={org} fileId={detail?fileId:null} onMaterial={onMaterial} onSelect={onSelect}/>:<div><a className="settings-back" href="#media">К списку файлов</a><p role="status">Нет доступа к файлам выбранной организации.</p></div>}
  </main>
}

export function MediaPicker({organization,files,onSelect}){
  const [open,setOpen]=useState(false),[input,setInput]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0)
  const path=open?'/organizations/'+encodeURIComponent(organization)+'/media-library?'+new URLSearchParams({q:query,page}):null
  const {data,error}=useCatalogPage(path)
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Выбрать из медиатеки</summary>
    {open && <>
      <label>Имя файла<input type="search" value={input} maxLength={200} onChange={e=>setInput(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();setQuery(input.trim());setPage(0)}}}/></label>
      <button type="button" className="secondary" onClick={()=>{setQuery(input.trim());setPage(0)}}>Найти файл</button>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Загрузка…</p>}
      {data && <>{!data.rows.length && <p>Файлы не найдены.</p>}
        <ul>{data.rows.map(asset=>{
          const included=files.some(file=>file.id===asset.id)
          return <li key={asset.id}><button type="button" className="secondary"
            disabled={included || asset.state!=='clean' || files.length>=10} onClick={()=>onSelect(asset)}>
            {asset.name} · {included?'Добавлен':states[asset.state]}</button></li>
        })}</ul><Pages page={page} setPage={setPage} more={data.hasMore}/></>}
    </>}
  </details>
}
