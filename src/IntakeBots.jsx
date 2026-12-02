import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

export function IntakeBots({path}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[open,setOpen]=useState(false)
  const settings=path.replace(/intake-tracking$/,'intake-bot-settings')
  async function load(){try{setData(await api(settings));setError('')}catch(e){setError(e.message)}}
  useEffect(()=>{if(open)load()},[settings,open])
  async function save(values){
    try{await api(settings,'PUT',values);await load()}catch(e){setError(e.message)}
  }
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Чаты приёма Telegram и MAX</summary>
    {open && data && <><p>Для отдельного бота приёма укажите адрес webhook {location.origin}/api/intake-bots/{decodeURIComponent(path.split('/')[2])}/telegram или /max.
    Комплекты секретов подключаются на сервере через INTAKE_BOT_CREDENTIALS_JSON.</p>
    {data.rows.map(r=><p key={r.provider+r.chat_id}>{r.provider} · {r.chat_id} · {r.credential} <button type="button" onClick={()=>save({provider:r.provider,chat:r.chat_id,
      credential:r.credential,enabled:!r.enabled,revision:r.revision})}>{r.enabled?'Отключить':'Включить'}</button></p>)}
    <form className="fields" onSubmit={e=>{e.preventDefault();save({...Object.fromEntries(new FormData(e.currentTarget)),enabled:true,revision:0})}}>
    <label>Бот<select name="provider"><option value="telegram">Telegram</option><option value="max">MAX</option></select></label>
    <label>ID исходного чата<input name="chat" required maxLength={200}/></label>
    <label>Комплект доступа<select name="credential" required>{data.aliases.map(a=><option key={a}>{a}</option>)}</select></label>
    <button disabled={!data.aliases.length}>Подключить исходный чат</button></form></>}
    {error && <p role="alert">{error}</p>}</details>
}
export function BotQuestions({path,note}){
  const [external,setExternal]=useState({}),[rows,setRows]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const id=useRef(crypto.randomUUID())
  const load=()=>api(path).then(setRows).catch(e=>setMessage(e.message))
  useEffect(()=>{load()},[path])
  async function send(){
    setBusy(true)
    try{const r=await api(path,'POST',{id:id.current,body:note});setMessage(r.state==='sent'?'Вопрос доставлен.':'Проверьте доставку в переписке.');if(r.state==='sent')id.current=crypto.randomUUID()}
    catch(e){setMessage(e.message)}finally{await load();setBusy(false)}
  }
  return <section><button type="button" disabled={busy || !note.trim()} onClick={send}>Отправить вопрос в исходный чат</button>
    <button type="button" onClick={load}>Проверить ответы</button>
    {rows.map(r=><p key={r.id}>{r.body} · {r.reply||({sent:'Ответ пока не поступил',uncertain:'Требуется сверка доставки',sending:'Отправляется'})[r.state]}
      {r.state!=='sent' && <><label>ID сообщения после сверки в чате<input value={external[r.id]||''} onChange={e=>setExternal({...external,[r.id]:e.target.value})}/></label>
       <button type="button" disabled={!external[r.id]?.trim()} onClick={async()=>{try{await api(path+'/'+r.id+'/confirm','PUT',{external:external[r.id]});await load()}catch(e){setMessage(e.message)}}}>Подтвердить по переписке</button></>}</p>)}
    {message && <p role="status">{message}</p>}</section>
}
