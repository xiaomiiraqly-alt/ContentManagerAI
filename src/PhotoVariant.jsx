import {NativePhotoCopy} from './NativePhotoCopy'
import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

const presets=[['Квадрат',1080,1080],['Портрет',1080,1350],['Широкий',1920,1080]]
const positions={centre:'По центру',north:'Сверху',south:'Снизу',east:'Справа',west:'Слева'}
export function PhotoVariant({sourceId,channel,files,onAttach,disabled=false}) {
  const [semantic,setSemantic]=useState(false)
  const [ranked,setRanked]=useState([])
  const [settings,setSettings]=useState({width:1080,height:1080,fit:'cover',position:'centre',format:'jpeg',quality:85})
  const [open,setOpen]=useState(false)
  const [jobs,setJobs]=useState([])
  const [jobId,setJobId]=useState('')
  const [version,setVersion]=useState(0)
  const [loadError,setLoadError]=useState('')
  const variant=jobs.find(job=>job.id===jobId)?.variant
  const [attached,setAttached]=useState(null)
  const [pending,setPending]=useState('')
  const [message,setMessage]=useState('')
  const width=Number(settings.width),height=Number(settings.height),quality=Number(settings.quality)
  const dimensions=[width,height].every(value=>Number.isInteger(value) && value>=1 && value<=4096)
  const valid=dimensions && width*height<=12000000 && Number.isInteger(quality) && quality>=1 && quality<=100
  const path='/assets/'+encodeURIComponent(sourceId)+'/photo-variants'
  useEffect(()=>{
    if(!open)return
    let current=true,timer
    async function refresh(){
      try{
        const rows=await api(path+'/jobs')
        if(!current)return
        setJobs(rows);setLoadError('')
        if(rows.some(row=>['queued','running'].includes(row.state)))timer=setTimeout(refresh,5000)
      }catch(error){if(current)setLoadError(error.message)}
    }
    refresh()
    return ()=>{current=false;clearTimeout(timer)}
  },[path,open,version])
  const chosen=Boolean(attached && files.some(file=>file.id===attached))
  function edit(changes){
    setSettings(previous=>({...previous,...changes}));setJobId('');setAttached(null);setMessage('')
  }
  async function prepare(){
    if(!valid || pending)return
    setPending('prepare');setMessage('')
    try{
      const job=await api(path+'/jobs','POST',{...settings,width,height,quality})
      setJobId(job.id);setAttached(null)
    }
    catch(error){setMessage(error.message)}
    finally{setPending('');setVersion(n=>n+1)}
  }
  async function changeJob(job,action){
    if(pending)return
    setPending(action);setMessage('')
    try{
      await api(path+'/jobs/'+job.id+'/'+action,'POST',{})
      if(action==='retry'){setJobId(job.id);setAttached(null)}
    }catch(error){setMessage(error.message)}
    finally{setPending('');setVersion(n=>n+1)}
  }
  async function attach(){
    if(!variant || !channel || pending || files.length>=10 || chosen)return
    setPending('attach');setMessage('')
    try{
      const asset=await api(path+'/'+encodeURIComponent(variant.id)+'/attach','POST',{channel})
      onAttach(channel,{id:asset.id,name:asset.name,caption:'',variantOf:sourceId})
      setAttached(asset.id)
    }catch(error){setMessage(error.message)}
    finally{setPending('')}
  }
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Подготовить копию фото для площадки</summary>
    <fieldset className="grid gap-2" disabled={Boolean(pending) || disabled}><legend>Размер и кадрирование</legend>
      <div>{presets.map(([label,w,h])=><button type="button" className="secondary" key={label} onClick={()=>edit({width:w,height:h})}>{label} · {w} × {h}</button>)}</div>
      {['width','height'].map(key=><label key={key}>{key==='width'?'Ширина, пикселей':'Высота, пикселей'}
        <input type="number" min="1" max="4096" step="1" value={settings[key]} onChange={event=>edit({[key]:event.target.value})}/></label>)}
      <label>Масштабирование<select value={settings.fit} onChange={event=>edit({fit:event.target.value})}>
        <option value="cover">Заполнить с обрезкой</option><option value="contain">Вписать целиком</option></select></label>
      <label>Положение изображения<select value={settings.position} onChange={event=>edit({position:event.target.value})}>
        {Object.entries(positions).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label><input type="checkbox" checked={semantic} onChange={e=>setSemantic(e.target.checked)}/>Учитывать содержание кадра локальной vision-моделью</label>
      <button type="button" disabled={!valid} onClick={async()=>{setPending('analyze');try{setRanked(await api('/assets/'+sourceId+'/photo-composition','POST',{width,height,semantic}))}catch(e){setMessage(e.message)}finally{setPending('')}}}>Сравнить кадрировки по детализации и контрасту</button>
      {ranked.length>0 && <ol>{ranked.map(item=><li key={item.position}><button type="button" onClick={()=>edit({position:item.position,fit:'cover'})}><img width="80" src={item.preview} alt=""/>{positions[item.position]} · {item.score}/100 {item.reason} {item.model}</button></li>)}</ol>}
      <label>Формат файла<select value={settings.format} onChange={event=>edit({format:event.target.value})}>
        {['jpeg','png','webp'].map(format=><option key={format} value={format}>{format.toUpperCase()}</option>)}</select></label>
      <label>Качество, от 1 до 100<input type="number" min="1" max="100" step="1" value={settings.quality}
        onChange={event=>edit({quality:event.target.value})}/></label>
      {!valid && <p role="alert">Укажите стороны от 1 до 4096 пикселей, площадь до 12 мегапикселей и качество от 1 до 100.</p>}
      <button type="button" className="secondary" disabled={!valid} onClick={prepare}>{pending==='prepare'?'Подготовка…':'Подготовить копию'}</button>
      <NativePhotoCopy sourceId={sourceId} settings={{...settings,width,height,quality}} disabled={!valid || Boolean(pending)}/>
      {loadError && <p role="alert">{loadError}</p>}
      <button type="button" className="secondary" onClick={()=>setVersion(n=>n+1)}>Обновить задания экспорта</button>
      {jobs.length>0 && <ul aria-label="Экспорты фото">{jobs.map(job=><li key={job.id}>
        {job.settings.width} × {job.settings.height} · {job.settings.format.toUpperCase()} · {
          {queued:'В очереди',running:'Обработка',ready:'Готово',failed:'Ошибка',cancelled:'Отменено'}[job.state]}
        {job.error && <p>{job.error}</p>}
        {job.variant && <button type="button" className="secondary" onClick={()=>{
          setSettings(job.settings);setJobId(job.id);setAttached(null)
        }}>Открыть копию</button>}
        {job.state==='queued' && <button type="button" className="secondary" onClick={()=>changeJob(job,'cancel')}>Отменить экспорт</button>}
        {['failed','cancelled'].includes(job.state) && <button type="button" className="secondary" onClick={()=>changeJob(job,'retry')}>Повторить экспорт</button>}
      </li>)}</ul>}
      {variant && <section aria-label="Готовая копия">
        <img src={'/api'+path+'/'+encodeURIComponent(variant.id)+'/download'} alt="Предпросмотр подготовленной копии" style={{maxWidth:'100%',maxHeight:280}}/>
        <p>{variant.width} × {variant.height} · {variant.format?.toUpperCase()} · {Number(variant.bytes).toLocaleString('ru-RU')} байт{variant.fromCache && ' · Из кеша'}</p>
        <a href={'/api'+path+'/'+encodeURIComponent(variant.id)+'/download'} download={variant.name}>Скачать копию</a>
        <p>В комплекте этой площадки копия займёт место исходного файла. Если убрать копию, оригинал вернётся в комплект.</p>
        {channel && <button className="secondary" type="button" disabled={files.length>=10 || chosen} onClick={attach}>
          {chosen?'Копия прикреплена к '+platforms[channel]:'Прикрепить к '+platforms[channel]}</button>}
        {files.length>=10 && !chosen && <p>У площадки уже 10 вложений. Уберите одно, чтобы добавить копию.</p>}
      </section>}
    </fieldset>
    {message && <p role="alert">{message}</p>}
  </details>
}
