import {useState} from 'react'
import {api} from './Access'
import {channelCanvases,visualFrame,textLayer,filled,layouts} from './visual-layout'
import {MediaPicker} from './MediaLibrary'
import {channelNetwork} from './channel-address'
import {platforms} from './calendar'

function ScenePreview({frame,channel}){
  const [w,h]=channelCanvases[channel]
  return <svg viewBox={'0 0 '+w+' '+h} style={{width:'100%',maxWidth:500}} aria-label="Предпросмотр кадра">
    <rect width={w} height={h} fill={frame.background}/>
    {frame.layers.map((l,i)=><svg key={i} x={l.x*w} y={l.y*h} width={l.w*w} height={l.h*h} opacity={l.opacity} overflow="hidden">
      {l.type==='image'?(l.assetId?<image href={'/api/assets/'+l.assetId+'/download'} width="100%" height="100%" preserveAspectRatio="xMidYMid slice"/>:<rect width="100%" height="100%" fill="#bbc6c0"/>):
        filled(l.text,frame.fields).split('\n').map((line,n)=><text key={n} x="0" y={l.size*w*(1+n*1.16)} fontSize={l.size*w} fill={l.color} fontFamily={l.font}>{line}</text>)}</svg>)}</svg>
}
function move(items,index,offset){const values=[...items];values.splice(index+offset,0,values.splice(index,1)[0]);return values}
export default function VisualProject({draft,update,onAttach,brand={}}){
  const frames=draft.visualFrames || [],[index,setIndex]=useState(0),[template,setTemplate]=useState('Анонс'),[channel,setChannel]=useState('telegram')
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[results,setResults]=useState([])
  const frame=frames[index],channels=draft.platforms.filter(k=>channelCanvases[channelNetwork(k)])
  const write=next=>{update('visualFrames',next);setResults([])},edit=patch=>write(frames.map((s,i)=>i===index?{...s,...patch}:s))
  function layer(i,patch){edit({layers:frame.layers.map((l,n)=>n===i?{...l,...patch}:l)})}
  async function render(){setBusy(true);setMessage('');setResults([])
    try{for(const target of channels)for(const scene of frames){
      const asset=await api('/organizations/'+encodeURIComponent(draft.organization)+'/visual-export','POST',{channel:target,frame:scene})
      setResults(prev=>[...prev,{...asset,channel:target}])
    }setMessage('Кадры сохранены в медиатеку. После проверки их можно приложить к площадкам.')}
    catch(e){setMessage(e.message)}finally{setBusy(false)}}
  async function attach(){setBusy(true);let n=0
    try{for(const r of results){const file=await api('/assets/'+r.id);if(file.state!=='clean')continue
      onAttach(r.channel,{id:r.id,name:r.name,caption:r.origin==='generated'?'ИИ-иллюстрация':''});n++}
      setMessage('Проверено кадров для прикрепления: '+n+' из '+results.length+'.')}
    catch(e){setMessage(e.message)}finally{setBusy(false)}}
  return <details className="wide"><summary>Визуальный проект и карусель · {frames.length}</summary>
    <fieldset disabled={busy}><label>Назначение изображений в публикации<select value={draft.visualPurpose || ''} onChange={e=>update('visualPurpose',e.target.value)}>
      <option value="">Выбрать</option><option value="illustration">Художественная иллюстрация</option><option value="documentary">Документальное подтверждение события</option></select></label>
    {draft.visualPurpose==='illustration' && <label>Тематический факт для иллюстрации<select value={draft.visualFactId || ''} onChange={e=>update('visualFactId',e.target.value)}>
      <option value="">Общая тема публикации</option>{(draft.facts||[]).map(f=><option key={f.id} value={f.id}>{f.claim}</option>)}</select></label>}
    <label>Предметный макет<select value={template} onChange={e=>setTemplate(e.target.value)}>{Object.keys(layouts).map(k=><option key={k}>{k}</option>)}</select></label>
    <button type="button" disabled={frames.length>=10} onClick={()=>{write([...frames,visualFrame(template,brand)]);setIndex(frames.length)}}>Добавить кадр</button>
    {frame && <>
      <label>Кадр<select value={index} onChange={e=>setIndex(Number(e.target.value))}>{frames.map((s,i)=><option value={i} key={i}>{i+1} · {s.template}</option>)}</select></label>
      <button type="button" disabled={!index} onClick={()=>{write(move(frames,index,-1));setIndex(index-1)}}>Переместить раньше</button>
      <button type="button" onClick={()=>{write(frames.filter((_,i)=>i!==index));setIndex(Math.max(0,index-1))}}>Убрать кадр</button>
      <label>Цвет фона<input type="color" value={frame.background} onChange={e=>edit({background:e.target.value})}/></label>
      {Array.from(new Set(frame.layers.flatMap(l=>Array.from((l.text||'').matchAll(/\{\{([^{}]{1,60})\}\}/g),m=>m[1])))).map(key=><label key={key}>{key}<input maxLength={240} value={frame.fields[key]||''} onChange={e=>edit({fields:{...frame.fields,[key]:e.target.value}})}/></label>)}
      <label>Предпросмотр для площадки<select value={channel} onChange={e=>setChannel(e.target.value)}>{Object.keys(channelCanvases).map(k=><option key={k} value={k}>{platforms[k]}</option>)}</select></label>
      <ScenePreview frame={frame} channel={channel}/>
      {frame.layers.map((l,i)=><details key={i}><summary>Слой {i+1} · {l.type==='text'?'Надпись':'Фото'}</summary>
        {l.type==='text'?<><label>Текст или поле в двойных фигурных скобках<textarea maxLength={800} value={l.text} onChange={e=>layer(i,{text:e.target.value})}/></label>
          <label>Шрифт<select value={l.font} onChange={e=>layer(i,{font:e.target.value})}>{['serif','sans-serif','monospace'].map(f=><option key={f}>{f}</option>)}</select></label>
          <label>Цвет<input type="color" value={l.color} onChange={e=>layer(i,{color:e.target.value})}/></label>
          <label>Размер шрифта, % ширины<input type="number" step=".1" min="1" max="25" value={Math.round(l.size*1000)/10} onChange={e=>layer(i,{size:Number(e.target.value)/100})}/></label></>:
          <MediaPicker files={[]} organization={draft.organization} onSelect={asset=>layer(i,{assetId:asset.id})}/>}
        {Object.entries({x:'Отступ слева',y:'Отступ сверху',w:'Ширина',h:'Высота',opacity:'Непрозрачность'}).map(([k,label])=><label key={k}>{label}, %<input type="number" min="0" max="100" step="1" value={Math.round(l[k]*100)}
          onChange={e=>layer(i,{[k]:Number(e.target.value)/100})}/></label>)}
        <button type="button" disabled={!i} onClick={()=>edit({layers:move(frame.layers,i,-1)})}>Переместить ниже</button>
        <button type="button" disabled={frame.layers.length<=1} onClick={()=>edit({layers:frame.layers.filter((_,n)=>n!==i)})}>Убрать слой</button>
      </details>)}
      {['Надпись','Фото','Водяной знак'].map(type=><button type="button" key={type} disabled={frame.layers.length>=16} onClick={()=>edit({layers:[...frame.layers,type==='Фото'?visualFrame().layers[0]:
        type==='Водяной знак'?{...textLayer('© '+draft.organization),size:.03,opacity:.6}:{...textLayer(),color:brand.paletteAccent||brand.paletteText||'#ffffff'}]})}>Добавить · {type}</button>)}
      <button type="button" disabled={!channels.length} onClick={render}>Подготовить кадры для {channels.map(k=>platforms[k]).join(', ')}</button>
      {results.length>0 && <button type="button" onClick={attach}>Приложить проверенные кадры</button>}
    </>}</fieldset>{message && <small role="status">{message}</small>}</details>
}
export function VideoStoryboard({scenes=[],update}){
  return <details className="wide"><summary>Раскадровка видеосценария · {scenes.length}</summary>
    {scenes.map((s,i)=><fieldset key={i}><legend>Сцена {i+1}</legend>{Object.entries({shot:'Кадр',speech:'Реплика',seconds:'Длительность, с'}).map(([k,t])=><label key={k}>{t}<input value={s[k]} type={k==='seconds'?'number':'text'} min="1" maxLength={500}
      onChange={e=>update(scenes.map((r,n)=>n===i?{...r,[k]:k==='seconds'?Number(e.target.value):e.target.value}:r))}/></label>)}
      <button type="button" onClick={()=>update(scenes.filter((_,n)=>n!==i))}>Убрать сцену</button></fieldset>)}
    <button type="button" disabled={scenes.length>=30} onClick={()=>update([...scenes,{shot:'',speech:'',seconds:5}])}>Добавить сцену</button>
    <p>Плановая длительность · {scenes.reduce((n,r)=>n+Number(r.seconds || 0),0)} с</p></details>
}
