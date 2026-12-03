import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,BookOpen,Plus} from 'lucide-react'
import {api} from './Access'
import {DocumentPolicy,ReferenceLibrary} from './KnowledgePolicy'
import {uploadOriginal} from './original-upload'

const editors=['editor','approver','admin']

function Library({organization,organizations,task}){
  const base='/organizations/'+encodeURIComponent(organization.id)
  const [catalog,setCatalog]=useState(null)
  const [catalogError,setCatalogError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [documentId,setDocumentId]=useState('')
  const [revision,setRevision]=useState(null)
  const [asset,setAsset]=useState('')
  const [title,setTitle]=useState('')
  const [indexing,setIndexing]=useState(false)
  const [uploading,setUploading]=useState(false)
  const [uploaded,setUploaded]=useState(null)
  const [uploadError,setUploadError]=useState('')
  const [uploadProgress,setUploadProgress]=useState('')
  const selectedUpload=useRef(null)
  const uploadedId=uploaded?.id
  const [uploadState,setUploadState]=useState('')
  async function upload(event){
    const file=event.target.files?.[0]
    event.target.value=''
    if(!file || uploading)return
    if(!/\.(?:pdf|docx|xlsx|txt|html?)$/i.test(file.name)){setUploadError('Выберите PDF, DOCX, XLSX, TXT или HTML.');return}
    if(file.size>25*1024*1024){setUploadError('Для индексации выберите документ до 25 МБ.');return}
    setUploading(true);setUploadError('')
    try{
      const data=await uploadOriginal(file,organization.id,setUploadProgress)
      setUploadState(data.state);setUploaded({id:data.id,name:file.name});setRefresh(n=>n+1)
    }catch(error){setUploadError(error.message)}
    finally{setUploading(false);setUploadProgress('')}
  }
  useEffect(()=>{
    if(!uploadedId || uploadState!=='quarantine')return
    let active=true,timer,interval=2000
    async function readState(){
      try{
        const data=await api('/assets/'+encodeURIComponent(uploadedId))
        if(!active)return
        setUploadError('')
        if(data.state==='quarantine'){
          timer=setTimeout(readState,interval)
          interval=Math.min(interval*2,30000)
        }else{
          setUploadState(data.state)
          setRefresh(n=>n+1)
        }
      }catch(error){if(active)setUploadError(error.message)}
    }
    readState()
    return ()=>{active=false;clearTimeout(timer)}
  },[uploadedId,uploadState,refresh])
  const [notice,setNotice]=useState('')
  const [indexError,setIndexError]=useState('')
  const [q,setQ]=useState('')
  const [mode,setMode]=useState('text')
  const [result,setResult]=useState(null)
  const [searchError,setSearchError]=useState('')
  const [searching,setSearching]=useState(false)
  const generation=useRef(0)
  useEffect(()=>{
    let active=true
    setCatalogError('')
    api(base+'/knowledge-documents').then(value=>{if(active)setCatalog(value)}).catch(error=>{if(active)setCatalogError(error.message)})
    return ()=>{active=false}
  },[base,refresh])
  useEffect(()=>{
    if(uploaded && selectedUpload.current!==uploaded.id && catalog?.assets.some(row=>row.id===uploaded.id)){
      selectedUpload.current=uploaded.id
      if(asset)return
      setAsset(uploaded.id)
      setTitle(current=>current.trim()?current:uploaded.name.replace(/\.[^.]+$/,'').slice(0,200))
    }
  },[asset,uploaded,catalog])
  function choose(id){
    const row=catalog.documents.find(item=>item.id===id)
    setDocumentId(id);setRevision(row?.revision??null);setTitle(row?.title??'');setAsset('');setIndexError('');setNotice('')
  }
  async function indexDocument(event){
    event.preventDefault()
    if(indexing || !asset || !title.trim())return
    setIndexing(true);setNotice('');setIndexError('')
    try{
      await api(base+'/knowledge-documents','POST',{assetId:asset,title:title.trim(),...(documentId?{documentId,revision}:{})})
      setUploaded(null);choose('');setNotice('Документ проиндексирован.');setRefresh(n=>n+1)
      resetSearch()
      location.hash='#knowledge'
    }catch(error){setIndexError(error.message)}
    finally{setIndexing(false)}
  }
  function resetSearch(){
    generation.current++;setSearching(false);setSearchError('');setResult(null)
  }
  async function search(event){
    event.preventDefault()
    if(!q.trim()||searching)return
    const request=++generation.current
    setSearching(true);setSearchError('');setResult(null)
    try{
      const answer=await api(base+'/knowledge-search','POST',{q:q.trim(),mode})
      if(request===generation.current)setResult(answer)
    }catch(error){if(request===generation.current)setSearchError(error.message)}
    finally{if(request===generation.current)setSearching(false)}
  }
  const adding=task==='add' && editors.includes(organization.role),reference=task==='references'
  const collection=!adding && !reference, scope=encodeURIComponent(organization.id)
  return <section className="analysis-panel document-catalog">
    {collection && <div className="catalog-list-heading"><h2>Документы организации</h2>
      {editors.includes(organization.role) && <a className="primary" href={'#knowledge/add/'+scope}><Plus size={16} aria-hidden="true"/>Добавить документ или редакцию</a>}</div>}
    {collection && <div className="resource-actions"><a className="secondary" href={'#knowledge/references/'+scope}><BookOpen size={16} aria-hidden="true"/>Справочники</a>
      <button type="button" className="secondary" disabled={indexing} onClick={()=>setRefresh(n=>n+1)}>Обновить список документов</button></div>}
    {collection && <><form className="fields knowledge-search" onSubmit={search}>
      <label>Поиск по страницам документов<input maxLength={500} value={q} onChange={event=>{setQ(event.target.value);resetSearch()}}/></label>
      <label>Способ поиска<select value={mode} onChange={event=>{setMode(event.target.value);resetSearch()}}>
        <option value="text">По тексту</option><option value="semantic">По смыслу</option><option value="combined">По тексту и смыслу</option></select></label>
      <button className="secondary" disabled={!q.trim()||searching}>{searching?'Поиск…':'Найти в документах'}</button>
    </form>
    {searchError && <p role="alert">{searchError}</p>}
    {result && <>{result.notice && <p role="status">{result.notice}</p>}{result.incomplete && <p role="status">Поиск охватил часть страниц.</p>}
      {!result.rows.length && <p>Совпадений не найдено.</p>}
      <ul>{result.rows.map(row=><li key={[row.documentId,row.revision,row.page].join('/')}>
        <a href={'/api'+base+'/knowledge-documents/'+encodeURIComponent(row.documentId)+'/revisions/'+encodeURIComponent(row.revision)+'/pages/'+encodeURIComponent(row.page)} target="_blank" rel="noopener noreferrer">
          {row.title} · {row.format?.toLowerCase()==='pdf'?'стр.':'часть'} {row.page}{row.pageLabel && ' · '+row.pageLabel}</a><p>{row.snippet}</p><small>Редакция {row.revision}</small></li>)}</ul></>}</>}
    {notice && <p role="status">{notice}</p>}
    {catalogError && <p role="alert">{catalogError}</p>}
    {!catalog && !catalogError && <p role="status">Загрузка документов…</p>}
    {catalog && collection && <>{catalog.documents.length===0?<p>Проиндексированных документов пока нет.</p>:<ul className="knowledge-rows">
      {catalog.documents.map(row=><li key={row.id}><a href={'/api'+base+'/knowledge-documents/'+row.id+'/revisions/'+row.revision+'/pages/1/original'}>{row.title}</a>
        {' · Редакция '+row.revision+(row.format?.toLowerCase()==='pdf'?' · Страниц ':' · Частей ')+row.pages}{row.sourceDate && ' · Документ от '+row.sourceDate}{row.state==='archived'?' · В архиве':''}{row.validUntil && ' · По '+row.validUntil}{row.note && <p>{row.note}</p>}
        {row.owner===organization.id && organization.role==='admin' && <DocumentPolicy key={row.policyRevision} document={row} organization={organization} organizations={organizations} onSaved={()=>setRefresh(n=>n+1)}/>}</li>)}</ul>}</>}
      {catalog && adding && <div className="document-upload">
        <div className="fields"><label>Загрузить файл на проверку<input type="file" accept=".pdf,.docx,.xlsx,.txt,.htm,.html" disabled={uploading}
          onChange={upload}/><small>PDF, DOCX, XLSX, TXT или HTML, до 25 МБ</small></label>
          {uploading && <p role="status">{uploadProgress || 'Загрузка файла…'}</p>}
          {uploaded && <p role="status">{uploaded.name} · {catalog.assets.some(row=>row.id===uploaded.id)?'Доступен для индексации':
            uploadState==='quarantine'?'На проверке':uploadState==='clean'?'Проверен, обновите список файлов':'Файл недоступен для индексации'}</p>}
          {uploaded && asset!==uploaded.id && catalog.assets.some(row=>row.id===uploaded.id) &&
            <button type="button" className="secondary" disabled={indexing} onClick={()=>{
              setAsset(uploaded.id)
              if(!title.trim())setTitle(uploaded.name.replace(/\.[^.]+$/,'').slice(0,200))
            }}>Выбрать загруженный файл</button>}
          {uploadError && <p role="alert">{uploadError}</p>}
        </div>
        <form className="fields" onSubmit={indexDocument}><fieldset disabled={indexing}>
          <label>Документ<select value={documentId} onChange={event=>choose(event.target.value)}><option value="">Новый документ</option>
            {catalog.documents.filter(row=>row.owner===organization.id).map(row=><option key={row.id} value={row.id}>{row.title} · ред. {row.revision}</option>)}</select></label>
          <label>Название документа<input required maxLength={200} value={title} onChange={event=>setTitle(event.target.value)}/></label>
          <label>Проверенный файл<select required value={asset} onChange={event=>setAsset(event.target.value)}>
            <option value="">Выберите файл</option>{catalog.assets.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          {!catalog.assets.length && <p>Проверенных файлов для индексации пока нет.</p>}
          <button className="secondary" type="submit" disabled={!asset||!title.trim()}>{indexing?'Индексация…':documentId?'Индексировать новую редакцию':'Индексировать документ'}</button>
        </fieldset></form>
        {indexError && <p role="alert">{indexError}</p>}
      </div>}
    {reference && <ReferenceLibrary organization={organization}/>}
  </section>
}

export function KnowledgeDocuments({organization,organizations=[],section='#knowledge'}){
  const [selected,setSelected]=useState('')
  const [route,task,requestedOrg]=section.split('/')
  const detail=route==='#knowledge' && ['add','references'].includes(task)
  const key=typeof organization==='object'?organization?.id:organization
  const active=key==='all'?(detail?organizations.find(row=>row.id===requestedOrg):organizations.find(row=>row.id===selected)??organizations[0]):organizations.find(row=>row.id===key && (!detail||row.id===requestedOrg))
  useEffect(()=>{if(detail && active)setSelected(active.id)},[detail,active?.id])
  const allowed=active && (task!=='add'||editors.includes(active.role))
  return <>{detail && <a className="settings-back" href="#knowledge"><ArrowLeft size={16} aria-hidden="true"/>К документам базы знаний</a>}
    <header className="page-heading"><h1>{detail?(task==='add'?'Добавить документ или редакцию':'Справочники'):'База знаний'}</h1>
      {detail && active && <p>{active.name}</p>}</header>
    {!detail && key==='all' && organizations.length>0 && <label className="planning-scope">Организация базы знаний<select value={active?.id??''} onChange={event=>setSelected(event.target.value)}>
    {organizations.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
    {allowed?<Library key={active.id} organization={active} organizations={organizations} task={detail?task:''}/>:<p role="status">{active?'У этой учётной записи нет прав на добавление документов.':'Нет доступных организаций.'}</p>}</>
}
