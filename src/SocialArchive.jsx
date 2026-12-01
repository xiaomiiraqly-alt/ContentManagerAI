import {channelNetwork} from './channel-address.js'
import {useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'
export function SocialArchive({channels,path,onSaved}){
  const targets=channels.filter(c=>['vk','max'].includes(channelNetwork(c.platform)))
  const [id,select]=useState(targets[0]?.id??''),[cursor,setCursor]=useState(0),[busy,setBusy]=useState(false),[message,notify]=useState('')
  async function read(){
    setBusy(true)
    try{const result=await api(path+'/read-page','POST',{channel:id,cursor})
      setCursor(result.next);notify('Добавлено '+result.added+', повторов '+result.duplicates+'. '+(result.overlapLimit?'Площадка вернула полную страницу за одну секунду. Следующая страница продолжит с предыдущей секунды. Для полной сверки этой секунды импортируйте файл выгрузки.':result.next===null?'История прочитана.':'Доступна следующая страница.'));onSaved()
    }catch(error){notify(error.message)}finally{setBusy(false)}
  }
  if(!targets.length)return null
  return <details><summary>Прочитать архив VK или Макс</summary><select aria-label="Источник архива" value={id} disabled={busy} onChange={e=>{select(e.target.value);setCursor(0);notify('')}}>{targets.map(c=><option key={c.id} value={c.id}>{channelLabel(c)}</option>)}</select>
    <button className="secondary" type="button" disabled={busy || cursor===null} onClick={read}>Прочитать страницу архива</button><p role="status">{message}</p></details>
}
