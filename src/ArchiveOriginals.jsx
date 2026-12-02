import {useState} from 'react'
import {api} from './Access'
import {uploadOriginal} from './original-upload'
export function ArchiveOriginals({path,org,editable}){
  const [rows,setRows]=useState([]),[message,notify]=useState(''),[busy,setBusy]=useState(false)
  const reload=()=>api(path).then(setRows).catch(e=>notify(e.message))
  async function add(e){
    const input=e.target,files=[...input.files]
    setBusy(true)
    try{
      for(const file of files){const asset=await uploadOriginal(file,org,notify);await api(path,'POST',{asset:asset.id})}
      await reload();notify('Оригиналы привязаны к архивной публикации.');input.value=''
    }catch(error){notify(error.message)}finally{setBusy(false)}
  }
  return <details onToggle={e=>{if(e.target===e.currentTarget && e.currentTarget.open)reload()}}><summary>Оригиналы в медиатеке</summary>
    {editable && <label>Добавить файлы публикации<input type="file" multiple disabled={busy} onChange={add}/></label>}
    {rows.map(f=><div key={f.id}>{f.state==='clean'?<a href={'/api/assets/'+f.id+'/download'} download>{f.name}</a>:f.name+' · файл на проверке или заблокирован'}</div>)}<p role="status">{message}</p></details>
}
