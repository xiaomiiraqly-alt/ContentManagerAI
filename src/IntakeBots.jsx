import {useEffect,useState} from 'react'
import {api} from './Access'
import './intake.css'

export function IntakeBots({path,isWorkspaceOwner}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false),[revision,setRevision]=useState(0),[chat,setChat]=useState(''),[chosen,setChosen]=useState('')
  const settings=path.replace(/intake-tracking$/,'intake-bot-settings')
  useEffect(()=>{
    let active=true
    api(settings).then(result=>{if(active){setData(result);setError('')}}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[settings,revision])
  async function save(values){
    setBusy(true);setError('');setNotice('')
    try{
      await api(settings,'PUT',{...values,provider:'telegram'})
      setData(await api(settings))
      if(values.revision===0)setChat('')
      setNotice(values.enabled?'Приём из чата включён.':'Приём из чата выключен.')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const credential=data?.aliases.includes(chosen)?chosen:data?.aliases[0]??''
  return <section aria-label="Telegram-бот" className="intake-bot-page"><h2>Telegram-бот</h2>
    <p>Сообщения из подключённых чатов попадают во входящие этой организации. Локальный ИИ распределяет их по темам.</p>
    {error && <p role="alert">{error} <button type="button" onClick={()=>setRevision(n=>n+1)}>Обновить подключения</button></p>}
    {!data && !error && <p role="status">Загружаем подключение…</p>}
    {data && <><h3>Подключённые чаты</h3>
      {!data.rows.length?<p>Пока нет подключённых чатов.</p>:<ul>{data.rows.map(r=><li key={r.chat_id}>
        <strong>{r.chat_id}</strong> · {r.enabled?(r.configured===false?'нет доступа к боту':'приём включён'):'приём выключен'}{' '}
        {r.legacy?<small>Настроен на сервере</small>:<button className="secondary" type="button" disabled={busy || (!r.enabled && r.configured===false)}
          onClick={()=>save({chat:r.chat_id,credential:r.credential,enabled:!r.enabled,revision:r.revision})}>{r.enabled?'Выключить приём':'Включить приём'}</button>}</li>)}</ul>}
      {credential?<form className="fields" onSubmit={e=>{e.preventDefault();save({chat:chat.trim(),credential,enabled:true,revision:0})}}>
        <label>ID чата Telegram<input required name="chat" value={chat} onChange={e=>setChat(e.target.value)} pattern="-?[1-9][0-9]{0,18}" maxLength={20} placeholder="-1001234567890"/></label>
        {data.aliases.length>1 && <label>Подключение бота<select value={credential} onChange={e=>setChosen(e.target.value)}>
          {data.aliases.map(a=><option key={a}>{a}</option>)}</select></label>}
        <button className="primary" disabled={busy}>Подключить чат</button>
      </form>:<p>{isWorkspaceOwner?<a href="#settings/connections/telegram">Добавить подключение Telegram</a>:'Подключение Telegram добавляет владелец рабочего пространства.'}</p>}
      <details><summary>Подключение Telegram к панели</summary>
        <p>Добавьте бота в нужный чат. Для приёма сообщений зарегистрируйте в Telegram один webhook для всех организаций.</p>
        <label>Адрес для Telegram<input readOnly value={location.origin+'/api/intake-bots/telegram'}/></label>
        {isWorkspaceOwner && <a href="#settings/connections/telegram">Управлять подключением Telegram</a>}
      </details>
    </>}
    {notice && <p role="status">{notice}</p>}
    <a href="#intake">Открыть входящие материалы</a>
  </section>
}
