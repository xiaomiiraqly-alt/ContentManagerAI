import {channelNetwork} from './channel-address.js'
import {useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'
export function SocialArchive({channels,path,onSaved}){
  const targets=channels.filter(c=>['vk','max'].includes(channelNetwork(c.platform)))
  const [id,select]=useState(targets[0]?.id??''),[cursor,setCursor]=useState(0),[busy,setBusy]=useState(false),[message,notify]=useState(''),[ids,editIds]=useState('')
  async function read(byId=false){
    setBusy(true)
    try{const result=await api(path+'/read-page','POST',{channel:id,cursor:cursor??0,...(byId?{ids:[...new Set(ids.trim().split(/[\s,]+/))]}:{})})
      if(!byId)setCursor(result.next);notify('Добавлено '+result.added+', повторов '+result.duplicates+'. '+(result.overlapLimit?'Площадка вернула сто постов с одной меткой времени. Продолжение начнётся с предыдущей миллисекунды. Добавьте известные ID за эту метку или импортируйте выгрузку.':byId?'Сверка по ID завершена.':result.next===null?'История прочитана.':'Доступна следующая страница.'));onSaved()
    }catch(error){notify(error.message)}finally{setBusy(false)}
  }
  if(!targets.length)return null
  return <details><summary>Прочитать архив VK или Макс</summary><select aria-label="Источник архива" value={id} disabled={busy} onChange={e=>{select(e.target.value);setCursor(0);notify('')}}>{targets.map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select>
    <button className="secondary" type="button" disabled={busy || cursor===null} onClick={()=>read()}>Прочитать страницу архива</button>
    {channelNetwork(targets.find(c=>c.id===id)?.platform)==='max' && <><label>ID постов Макс, до 100 через запятую<input value={ids} onChange={e=>editIds(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={busy || !ids.trim()} onClick={()=>read(true)}>Прочитать указанные посты</button></>}<p role="status">{message}</p></details>
}
