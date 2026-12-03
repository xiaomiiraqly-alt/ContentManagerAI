import {useEffect,useState} from 'react'
import {api} from './Access'

const path='/connections/publication-channels'
const labels={vk:'ВКонтакте',max:'Макс',telegram:'Telegram'}
function ChannelKey({channel,onSaved}){
  const [key,setKey]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
  const settings='#settings/channel/'+encodeURIComponent(channel.id)
  async function change(event,remove=false){
    event.preventDefault()
    if(remove&&!window.confirm('Отключить ключ этого канала?'))return
    setBusy(true);setError('');setMessage('')
    try{
      const data=await api(path+'/'+encodeURIComponent(channel.id),remove?'DELETE':'PUT',{
        revision:channel.revision,...(remove?{}:{target:channel.target,token:key.trim()})
      })
      onSaved(data);setKey('');setMessage(remove?'Ключ отключён.':'Ключ сохранён.')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <form className="fields" aria-busy={busy||undefined} onSubmit={change}>
    <p>{channel.target?'Идентификатор канала · '+channel.target:'Укажите идентификатор сообщества или чата в настройках канала.'} <a href={settings}>Настройки канала</a></p>
    {channel.target && <label>{channel.configured?'Новый ключ API':'Ключ API'}<input type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)} maxLength={2048} required/></label>}
    <div className="flex flex-wrap gap-2">
      {channel.target && <button type="submit" className="primary" disabled={busy||!key.trim()}>{busy?'Сохраняем…':channel.configured?'Заменить ключ':'Сохранить ключ'}</button>}
      {channel.configured && <button className="secondary" type="button" disabled={busy} onClick={event=>change(event,true)}>Отключить ключ</button>}
    </div>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </form>
}
export function PublicationConnections(){
  const [rows,setRows]=useState(null),[selected,setSelected]=useState(''),[error,setError]=useState('')
  const channel=rows?.find(row=>row.id===selected)
  async function load(){
    try{const data=await api(path);setRows(data);setSelected(id=>data.some(row=>row.id===id)?id:(data[0]?.id||''));setError('')}
    catch(e){setError(e.message)}
  }
  useEffect(()=>{load()},[])
  return <section className="setting-form"><h2>Каналы публикаций</h2>
    {error && <p role="alert">{error} <button type="button" onClick={load}>Повторить</button></p>}
    {!rows&&!error && <p role="status">Загрузка каналов…</p>}
    {rows?.length===0 && <p>Добавьте Telegram, ВКонтакте или Макс в <a href="#settings/organizations">настройках организации</a>.</p>}
    {channel && <><label>Канал<select aria-label="Канал" value={selected} onChange={e=>setSelected(e.target.value)}>{rows.map(row=><option key={row.id} value={row.id}>{row.organization} · {row.name||labels[row.network]}</option>)}</select></label>
      <p>{channel.configured?(channel.matched?'Ключ добавлен':'Ключ привязан к другому адресату. Проверьте идентификатор и замените ключ.'):'Ключ ещё не добавлен'}</p>
      <ChannelKey key={channel.id} channel={channel} onSaved={updated=>setRows(current=>current.map(row=>row.id===updated.id?updated:row))}/></>}
  </section>
}
