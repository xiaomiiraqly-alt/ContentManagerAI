import {useEffect,useState} from 'react'
import {ArrowLeft,ChevronRight,Cloud,Folder} from 'lucide-react'
import {api} from './Access'
import './yandex-disk.css'

const sizes=new Intl.NumberFormat('ru',{maximumFractionDigits:1})
function fileSize(bytes){
  return bytes<1024*1024?sizes.format(bytes/1024)+' КБ':sizes.format(bytes/1024/1024)+' МБ'
}

export function YandexDisk({base,org,onImported}){
  const [catalog,setCatalog]=useState(null),[source,setSource]=useState(null),[listing,setListing]=useState(null)
  const [url,setUrl]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState('')
  const [retry,setRetry]=useState(0),[selected,setSelected]=useState([]),[results,setResults]=useState([])
  const [pages,setPages]=useState([0])
  useEffect(()=>{
    let live=true
    api(base).then(data=>{if(live)setCatalog(data)}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[base,retry])
  function show(item,page){
    setSource(item);setListing(page);setSelected([]);setResults([])
  }
  async function connect(event){
    event.preventDefault();setBusy('Подключаем ссылку…');setError('')
    try{
      const data=await api(base,'POST',{url:url.trim()})
      setCatalog(previous=>({...previous,sources:[...previous.sources.filter(s=>s.id!==data.source.id),data.source]}))
      setPages([0]);setUrl('');show(data.source,data.listing)
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function browse(item,path='/',history=[0]){
    setBusy('Открываем Яндекс Диск…');setError('')
    try{
      const page=await api(base+'/'+item.id+'?'+new URLSearchParams({path,offset:history.at(-1)}))
      setPages(history);show(item,page)
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function disconnect(item){
    if(!window.confirm('Отключить «'+item.name+'»? Уже добавленные в медиатеку файлы сохранятся.'))return
    setError('');setBusy('Отключаем ссылку…')
    try{
      await api(base+'/'+item.id,'DELETE')
      setCatalog(previous=>({...previous,sources:previous.sources.filter(row=>row.id!==item.id)}))
    }catch(e){setError(e.message)}finally{setBusy('')}
  }
  async function importFiles(paths){
    const completed=[]
    setError('');setResults([])
    for(const [index,path] of paths.entries()){
      const name=listing.items.find(item=>item.path===path)?.name??path
      setBusy('Добавляем '+(index+1)+' из '+paths.length+' · '+name)
      try{
        const row=await api(base+'/'+source.id+'/import','POST',{path})
        completed.push({...row,path})
      }catch(e){completed.push({name,path,error:e.message})}
      setResults([...completed])
    }
    setSelected(completed.filter(row=>row.error).map(row=>row.path))
    setBusy('')
    if(completed.some(row=>row.id))onImported()
  }
  const files=listing?.items.filter(item=>item.type==='file'&&!item.restriction)??[]
  return <section className="disk-panel" aria-label="Яндекс Диск">
    <h2><Cloud size={19} aria-hidden="true"/>Яндекс Диск</h2>
    {catalog?.editable && !source && <form onSubmit={connect} className="disk-connect">
      <label>Публичная ссылка на файл или папку<input type="url" placeholder="https://disk.yandex.ru/d/…" required maxLength={2048}
        value={url} onChange={e=>setUrl(e.target.value)}/></label>
      <button type="submit" className="secondary" disabled={!!busy || !url.trim()}>Подключить ссылку</button>
    </form>}
    {!source && (catalog?.sources?.length>0?<ul className="disk-list">
      {catalog.sources.map(row=><li key={row.id}><button type="button" className="disk-folder" disabled={!!busy} onClick={()=>browse(row)}>
        <span>{row.name}</span><ChevronRight size={16} aria-hidden="true"/></button>
        {catalog.editable && <button type="button" className="disk-unlink" aria-label={'Отключить '+row.name} disabled={!!busy} onClick={()=>disconnect(row)}>Отключить</button>}</li>)}
    </ul>:catalog?.editable===false && <p>Подключённых ссылок пока нет.</p>)}
    {source && listing && <>
      <div className="disk-navigation">
        <button type="button" className="settings-back" disabled={!!busy} onClick={()=>{
          if(listing.path==='/'){show(null,null);setError('')}
          else browse(source,listing.path.slice(0,listing.path.lastIndexOf('/'))||'/')
        }}><ArrowLeft size={15} aria-hidden="true"/>{listing.path==='/'?'К подключённым ссылкам':'На уровень выше'}</button>
        <h3>{source.name}{listing.path!=='/' && ' / '+listing.path.slice(1).split('/').join(' / ')}</h3>
      </div>
      {listing.type==='dir' && catalog.editable && files.length>0 && <label className="disk-check">
        <input type="checkbox" disabled={!!busy} checked={selected.length===files.length}
          onChange={e=>setSelected(e.target.checked?files.map(item=>item.path):[])}/>Выбрать все файлы на странице</label>}
      <ul className="disk-list">{listing.items.map(item=><li key={item.path}>
        {item.type==='dir'?<button type="button" className="disk-folder" disabled={!!busy} onClick={()=>browse(source,item.path)}>
          <Folder size={16} aria-hidden="true"/><span>{item.name}</span><ChevronRight size={16} aria-hidden="true"/></button>:
          <><label className="disk-check">{catalog.editable && listing.type==='dir' && <input type="checkbox"
            disabled={!!busy || !!item.restriction} checked={selected.includes(item.path)}
            onChange={e=>setSelected(rows=>e.target.checked?[...rows,item.path]:rows.filter(path=>path!==item.path))}/>}
            <span>{item.name}</span></label><small>{item.restriction || fileSize(item.size)}</small></>}
      </li>)}</ul>
      {!listing.items.length && <p>В этой папке пока нет файлов.</p>}
      {(pages.length>1 || listing.more) && <nav className="disk-actions" aria-label="Страницы Яндекс Диска">
        <button type="button" className="secondary" disabled={!!busy || pages.length===1} onClick={()=>browse(source,listing.path,pages.slice(0,-1))}>Назад</button>
        <span>Страница {pages.length}</span>
        <button type="button" className="secondary" disabled={!!busy || !listing.more} onClick={()=>browse(source,listing.path,[...pages,listing.nextOffset])}>Далее</button>
      </nav>}
      {catalog.editable && files.length>0 && <button type="button" className="primary" disabled={!!busy || (listing.type==='dir'&&!selected.length)}
        onClick={()=>importFiles(listing.type==='file'?[listing.path]:selected)}>
        {listing.type==='file'?'Добавить файл в медиатеку':'Добавить в медиатеку'+(selected.length?' ('+selected.length+')':'')}</button>}
      {results.length>0 && <ul className="disk-results" aria-label="Результаты добавления">{results.map(row=><li key={row.path}>
        {row.id?<><a href={'#media/file/'+encodeURIComponent(org)+'/'+row.id}>{row.name}</a> · {row.existing?'уже в медиатеке':'добавлен, ожидает проверки'}</>:
          <span role="alert">{row.name} · {row.error}</span>}</li>)}</ul>}
    </>}
    {busy && <p role="status">{busy}</p>}
    {error && <p role="alert">{error}{!catalog && <> <button type="button" className="secondary" onClick={()=>{setError('');setRetry(n=>n+1)}}>Повторить загрузку</button></>}</p>}
  </section>
}
