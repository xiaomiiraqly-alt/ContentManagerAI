import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
const labels={withdraw:'Отзыв публикации',media:'Замена медиа или перестройка альбома',correction:'Отдельная карточка исправления',compare:'Сверка с каналом'}
const states={manual:'Ожидает ручной работы в канале',pending:'Запрос передан',unknown:'Исход не установлен',unavailable:'Запись недоступна для автоматической сверки',rejected:'Действие не выполнено',confirmed:'Подтверждено',matching:'Совпадает с редакцией',different:'Обнаружено расхождение'}
export function PlacementOperations({row,path,canApprove}){
  const [open,setOpen]=useState(false),[items,setItems]=useState([]),[kind,setKind]=useState('compare'),[note,setNote]=useState(''),[apiMode,useApi]=useState(false)
  const [busy,setBusy]=useState(false),[message,notify]=useState(''),[reload,refresh]=useState(0)
  const [replacement,setReplacement]=useState('')
  const requestId=useRef(null)
  useEffect(()=>{if(!open)return;let active=true
    api(path).then(r=>{if(active)setItems(r.filter(v=>v.channel_id===row.channel_id && v.revision===row.revision))}).catch(e=>{if(active)notify(e.message)})
    return ()=>{active=false}},[path,row.channel_id,row.revision,open,reload])
  async function submit(job,done){
    setBusy(true);notify('')
    try{
      if(job)await api(path+'/'+job+'/confirm','POST',{note,done})
      else{
        const data={channel:row.channel_id,revision:row.revision,kind,note,useApi:apiMode,...(kind==='media' && apiMode && replacement?{replacementRevision:Number(replacement)}:{})}
        const key=JSON.stringify(data)
        if(requestId.current?.key!==key)requestId.current={key,id:crypto.randomUUID()}
        await api(path,'POST',{...data,id:requestId.current.id})
      }
      requestId.current=null;setNote('');refresh(v=>v+1)
    }catch(error){notify(error.message)}finally{setBusy(false)}
  }
  return <details onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.target.open)}}><summary>Сверка, отзыв и отдельное исправление</summary>
    {canApprove && <><label>Операция<select value={kind} onChange={e=>{setKind(e.target.value);useApi(false)}}>{Object.entries(labels).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
      <label>{kind==='correction'?'Текст исправления':'Причина, задание или результат ручной сверки'}<textarea value={note} maxLength={4000} onChange={e=>setNote(e.target.value)}/></label>
      {kind==='media' && <p>Откройте публикацию в канале, замените нужные вложения и проверьте порядок и подписи. Запишите результат в журнале.</p>}
      {kind==='compare' && row.platform==='telegram' && <p>Bot API не позволяет прочитать произвольное старое сообщение. Сверьте его в канале и запишите результат.</p>}
      {kind==='media' && apiMode && <label>Согласованная версия материала с новыми вложениями<input type="number" min="1" value={replacement} onChange={e=>setReplacement(e.target.value)}/></label>}
      {['media','compare','withdraw'].includes(kind) && !(kind==='compare' && row.platform==='telegram') && <label><input type="checkbox" checked={apiMode} onChange={e=>useApi(e.target.checked)}/>{kind==='withdraw'?'Разрешить удаление этой записи через подключённый API':kind==='media'?'Применить вложения согласованной версии через API':'Проверить через подключённый API'}</label>}
      <button type="button" className="secondary" disabled={busy || !note.trim()} onClick={()=>submit()}>{kind==='withdraw' && apiMode?'Удалить указанную публикацию':'Зарегистрировать действие'}</button>
    </>}
    {items.map(item=><div key={item.id}><strong>{labels[item.kind]} · {states[item.state]}</strong><p>{item.note} · {item.actor??'Обработчик'} · {new Date(item.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>
      {item.correction_id && <p>Исправление в календаре · {item.correction_id}</p>}{item.resolution && <p>{item.resolution}</p>}
      {canApprove && (['manual','unknown','unavailable','different'].includes(item.state) || item.state==='pending' && Date.now()-Date.parse(item.created_at)>120000) && <>{[true,false].map(done=><button type="button" key={String(done)} className="secondary" disabled={busy || !note.trim()} onClick={()=>submit(item.id,done)}>{done?'Подтвердить по результату ручной проверки':'Зафиксировать невыполнение'}</button>)}</>}</div>)}
    <span role="status">{message}</span></details>
}
