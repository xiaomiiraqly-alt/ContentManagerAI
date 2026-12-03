import {useEffect,useState} from 'react'
import {api} from './Access'
import {FreeAiProviders} from './FreeAiProviders'
import {PublicationConnections} from './PublicationConnections'
import './api-connections.css'

const telegram='/connections/telegram'

function TelegramConnection(){
  const [data,setData]=useState(null),[selected,setSelected]=useState('')
  const [token,setToken]=useState(''),[confirmRemove,setConfirmRemove]=useState(false)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    let active=true
    api(telegram).then(result=>{if(active){setData(result);setError('')}}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[reload])
  const account=data?.accounts.find(row=>row.alias===selected)||data?.accounts[0]
  async function update(method,body,suffix='',message){
    if(busy||!account)return
    setBusy(true);setNotice('');setError('')
    try{
      const result=await api(telegram+'/'+encodeURIComponent(account.alias)+suffix,method,{...body,revision:account.revision})
      setData(old=>({...old,accounts:old.accounts.map(row=>row.alias===result.alias?result:row)}))
      setToken('');setConfirmRemove(false);setNotice(message)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="connection-telegram" aria-busy={busy||undefined}><h3>Telegram-бот для входящих</h3>
    {error && <p role="alert">{error} <button type="button" className="secondary" disabled={busy} onClick={()=>setReload(n=>n+1)}>Обновить сведения</button></p>}
    {!data && !error && <p role="status">Загрузка подключения…</p>}
    {account && <>
      {data.accounts.length>1 && <label>Подключение<select disabled={busy} value={account.alias}
        onChange={e=>{setSelected(e.target.value);setToken('');setConfirmRemove(false);setNotice('');setError('')}}>
        {data.accounts.map(row=><option key={row.alias}>{row.alias}</option>)}</select></label>}
      <p>{account.configured?'Токен сохранён.':'Получите токен для своего бота в BotFather.'} <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">Открыть BotFather</a></p>
      <form className="fields" onSubmit={e=>{e.preventDefault();update('PUT',{token:token.trim()},'','Токен сохранён. Проверьте адрес приёма ниже.')}}>
        <label>{account.configured?'Новый токен бота':'Токен бота'}<input type="password" autoComplete="new-password" spellCheck={false}
          value={token} required maxLength={252} disabled={busy} onChange={e=>setToken(e.target.value)}/></label>
        {account.configured && token && <p>После замены токена зарегистрируйте адрес приёма для нового ключа.</p>}
        <button className="primary" disabled={busy||!token.trim()}>{account.configured?'Заменить токен':'Сохранить токен'}</button>
      </form>
      <h4>Приём сообщений</h4>
      {data.target?<><p>Telegram будет отправлять сообщения бота по этому адресу.</p><code className="connection-target">{data.target}</code></>:
        <p>Откройте панель по публичному HTTPS-адресу, чтобы зарегистрировать приём сообщений.</p>}
      {account.webhookUrl && <p>Последний зарегистрированный адрес — {account.webhookUrl}</p>}
      <div className="connection-actions">
        <button type="button" className="secondary" disabled={busy||!account.configured||!data.target||!!token}
          onClick={()=>update('POST',{url:data.target},'/webhook','Telegram подтвердил адрес приёма.')}>Зарегистрировать адрес в Telegram</button>
        <a href="#intake/telegram">Подключить чаты организации</a>
      </div>
      {account.configured && (confirmRemove?<div className="connection-revoke">
        <p>Приём из подключённых чатов остановится. Чтобы возобновить его, потребуется снова добавить токен и зарегистрировать адрес.</p>
        <button className="secondary" disabled={busy} onClick={()=>update('DELETE',{},'','Токен удалён. Приём сообщений остановлен.')}>Удалить токен из панели</button>
        <button className="secondary" disabled={busy} onClick={()=>setConfirmRemove(false)}>Отмена</button>
      </div>:<button className="secondary" disabled={busy} onClick={()=>setConfirmRemove(true)}>Отключить бота</button>)}
    </>}
    {busy && <p role="status">Сохраняем изменения…</p>}{notice && <p role="status">{notice}</p>}
  </section>
}

export function ApiConnections(){
  const bot=location.hash==='#settings/connections/telegram'
  const publication=location.hash==='#settings/connections/channels'
  return <div className="api-connections">
    <nav className="connection-menu" aria-label="Тип подключения">
      <a href="#settings/connections" aria-current={!bot&&!publication?'page':undefined}>ИИ и поиск</a>
      <a href="#settings/connections/telegram" aria-current={bot?'page':undefined}>Telegram</a>
      <a href="#settings/connections/channels" aria-current={publication?'page':undefined}>Каналы публикаций</a>
    </nav>
    {bot?<TelegramConnection/>:publication?<PublicationConnections/>:<FreeAiProviders connections/>}
  </div>
}
