import {useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'

export function DispatchOptions({channel,targets,disabled,onQueue}){
  const [when,setWhen]=useState('calendar'),[at,setAt]=useState(''),[after,setAfter]=useState('')
  return <details><summary>Время и порядок · {channelLabel(channel)}</summary>
    <label>Начало доставки<select value={when} onChange={e=>setWhen(e.target.value)}>
      <option value="calendar">По календарю</option><option value="now">Сейчас, даже если плановая дата позже</option><option value="at">В указанное время (МСК)</option>
    </select></label>
    {when==='at' && <input type="datetime-local" aria-label="Время этого канала (МСК)" value={at} onChange={e=>setAt(e.target.value)}/>}
    <label>Ждать подтверждения другого канала<select value={after} onChange={e=>setAfter(e.target.value)}>
      <option value="">Не ждать</option>{targets.filter(item=>item.id!==channel.id).map(item=><option key={item.id} value={item.id}>{channelLabel(item)}</option>)}
    </select></label>
    <button type="button" className="secondary" disabled={disabled || (when==='at' && !at)} onClick={()=>onQueue({when,
      ...(when==='at'?{at:new Date(at+':00+03:00').toISOString()}:{}),...(after?{after}:{})})}>Запланировать этот канал</button>
  </details>
}

export function RubricPolicy({organization,rubric}){
  const [message,setMessage]=useState(''),[grace,setGrace]=useState(60),[action,setAction]=useState('review'),[delay,setDelay]=useState(60)
  async function save(e){
    e.preventDefault()
    const fields={grace,action,delay:Number(delay)}
    try{await api('/organizations/'+encodeURIComponent(organization)+'/delivery-policy','PUT',{...fields,rubric:rubric??'',grace:Number(fields.grace)})
      setMessage('Правило сохранено для новых заданий рубрики.')}catch(err){setMessage(err.message)}
  }
  return <details><summary>Правило просрочки · {rubric||'Без рубрики'}</summary>
    <div><label>Допуск после срока, минуты<input name="grace" type="number" value={grace} onChange={e=>setGrace(e.target.value)} min="1" max="10080" required/></label>
      <label>При просрочке<select value={action} onChange={e=>setAction(e.target.value)}><option value="review">Передать редактору для решения или переноса</option><option value="reschedule">Автоматически перенести от момента восстановления</option><option value="skip">Пропустить</option><option value="send">Опубликовать при возобновлении</option></select></label>
      {action==='reschedule' && <label>Перенести на сколько минут<input type="number" min="1" max="10080" value={delay} onChange={e=>setDelay(e.target.value)}/></label>}
      <button className="secondary" type="button" onClick={save}>Сохранить правило</button><span role="status">{message}</span>
    </div></details>
}

export function GroupDispatch({targets,path,revision,refresh,disabled}){
  const [selected,setSelected]=useState([]),[at,setAt]=useState(''),[busy,setBusy]=useState(false),[message,notify]=useState('')
  async function save(){
    setBusy(true)
    try{
      const data=await api(path.replace(/\/deliveries$/,'/delivery-group'),'POST',{channels:selected,at:new Date(at+':00+03:00').toISOString(),revision})
      notify('На один срок запланировано каналов: '+data.jobs.length);refresh()
    }catch(error){notify(error.message)}finally{setBusy(false)}
  }
  if(targets.length<2)return null
  return <details><summary>Общий срок для нескольких каналов</summary>
    {targets.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/>{channelLabel(c)}</label>)}
    <label>Общий срок выпуска (МСК)<input type="datetime-local" value={at} onChange={e=>setAt(e.target.value)}/></label>
    <button type="button" className="secondary" disabled={disabled || busy || !at || selected.length<2} onClick={save}>Запланировать выбранные каналы</button><p role="status">{message}</p></details>
}
