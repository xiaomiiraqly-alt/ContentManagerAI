import {useState} from 'react'
import {api} from './Access'
import {MediaPicker} from './MediaLibrary'

export function VideoTimeline({id,organization,options,setOptions,start,end,onStart}){
  const [semantic,setSemantic]=useState(false)
  const [message,setMessage]=useState(''),[scenes,setScenes]=useState([]),[working,setWorking]=useState(false),[other,setOther]=useState(null)
  const set=(key,v)=>setOptions(prev=>({...prev,[key]:v})),segments=options.segments || [],cues=options.cues || []
  async function act(fn){setWorking(true);setMessage('');try{await fn()}catch(e){setMessage(e.message)}finally{setWorking(false)}}
  const base='/assets/'+id
  async function speech(){const {result}=await api(base+'/transcript')
    if(!result?.stale && result?.segments?.length){set('cues',result.segments.filter(c=>c.end>Number(start)*1000 && c.start<Number(end)*1000));setMessage('Загружены реплики выбранного интервала.');return}
    const job=await api(base+'/recognition-jobs','POST',{kind:'transcript'})
    if(['failed','cancelled'].includes(job.state))await api(base+'/recognition-jobs/'+job.id+'/retry','POST',{})
    setMessage('Распознавание в очереди. Нажмите снова, чтобы загрузить готовые реплики.')}
  return <details><summary>Монтаж и субтитры</summary>
    <label>Композиция<select value={options.aspect || 'original'} onChange={e=>set('aspect',e.target.value)}>
      <option value="original">По ориентации исходника</option><option value="vertical">Вертикальная 9:16</option><option value="square">Квадрат 1:1</option></select></label>
    <label>Заставка перед роликом, 2 с<input value={options.intro || ''} maxLength={120} onChange={e=>set('intro',e.target.value)}/></label>
    <label>Начальный титр<input value={options.title || ''} maxLength={120} onChange={e=>set('title',e.target.value)}/></label>
    <label><input type="checkbox" checked={semantic} onChange={e=>setSemantic(e.target.checked)}/>Подобрать сюжетные фрагменты по содержанию и речи</label>
    <button type="button" disabled={working} onClick={()=>act(async()=>{const found=await api(base+'/video-scenes','POST',{start:Number(start),semantic});setScenes(found);if(!found.length)setMessage('В следующих двух минутах смена сцены не обнаружена.')})}>Найти смены сцен</button>
    {scenes.map(s=><button type="button" key={s.start} onClick={()=>onStart(s.start,s.end)}>{s.reason} · {s.start.toFixed(2)} с</button>)}
    {organization && <><p>Источник следующей сцены · {other?.name || 'основное видео'}</p><MediaPicker organization={organization} files={[]} onSelect={setOther}/></>}
    <button type="button" onClick={()=>setOther(null)}>Основное видео</button>
    <button type="button" disabled={segments.length>=12} onClick={()=>set('segments',[...segments,{start:Number(start),end:Number(end),...(other?{assetId:other.id}:{})}])}>Добавить интервал в монтаж</button>
    <ol>{segments.map((s,i)=><li key={i}>{s.start}–{s.end} с · {s.assetId || 'основное видео'} <button type="button" onClick={()=>set('segments',segments.filter((_,n)=>n!==i))}>Убрать</button></li>)}</ol>
    {organization && ['logo','voice'].map(k=><details key={k}><summary>{k==='logo'?'Логотип PNG':'Дорожка озвучивания WAV'}{options[k]?' · выбрана':''}</summary>
      <MediaPicker organization={organization} files={[]} onSelect={asset=>set(k,asset.id)}/>
      <button type="button" onClick={()=>setOptions(prev=>{const next={...prev};delete next[k];return next})}>Убрать</button></details>)}
    <button type="button" disabled={working} onClick={()=>act(speech)}>Распознать речь / загрузить субтитры интервала</button>
    {cues.map((cue,i)=><fieldset key={i}><legend>Реплика {i+1}</legend>{['start','end','text'].map(k=><label key={k}>{({start:'Начало, мс',end:'Конец, мс',text:'Текст'})[k]}
      <input type={k==='text'?'text':'number'} value={cue[k]} onChange={e=>set('cues',cues.map((row,n)=>n===i?{...row,[k]:k==='text'?e.target.value:Number(e.target.value)}:row))}/></label>)}</fieldset>)}
    {message && <small role="status">{message}</small>}</details>
}
