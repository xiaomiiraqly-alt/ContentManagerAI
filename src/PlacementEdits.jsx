import {detectSensitivity} from './sensitivity'
import {PlacementOperations} from './PlacementOperations'
import {plainText} from './editor-data'
import {useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

function Edition({row,path,reload,canApprove}){
  const latest=row.edits.at(-1)
  const [disclosure,setDisclosure]=useState('')
  const [draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const network=platforms[row.platform]
  const current=latest?.body ?? row.original
  const captionLength=row.caption && draft!==null?Array.from(plainText(draft.trim())).length:0
  async function save(action){
    setBusy(true);setError('')
    try{
      const payload={channel:row.channel_id,revision:row.revision,edition:latest?.edition ?? 0}
      if(!action){payload.body=draft;if(disclosure.trim())payload.disclosureReason=disclosure.trim()}
      await api(path+action,'POST',payload)
      setDraft(null);setDisclosure('')
      await reload()
    }catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <section className="grid gap-2 my-3" aria-label={platforms[row.platform]+' · версия '+row.revision}>
    <strong>{platforms[row.platform]} · версия материала {row.revision}</strong>
    <details><summary>Исходный согласованный текст</summary><p className="whitespace-pre-wrap">{row.original}</p></details>
    {row.edits.map(edit=><div key={edit.edition} className="border-l pl-3">
      <strong>Правка {edit.edition}</strong> · {edit.confirmedAt?(edit.apiState==='confirmed'?'Подтверждена '+network:'Подтверждена вручную'):({pending:'Отправляется в '+network,unknown:'Требуется сверка в канале',rejected:row.platform==='telegram'?'Telegram отклонил запрос':'Правка '+network+' не выполнена. Сверьте запись'}[edit.apiState] ?? 'Ожидает изменения в канале')}
      <p className="whitespace-pre-wrap">{edit.body}</p>
      <small>Предложил(а) {edit.proposer}{edit.confirmedAt && ' · Подтвердил(а) '+edit.confirmer+' · '+new Date(edit.confirmedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК'}</small>
    </div>)}
    {canApprove && (latest && !latest.confirmedAt ? <>
      {row.canSend && !latest.apiState && <button type="button" className="secondary" disabled={busy} onClick={()=>save('/send')}>Отправить правку в {network}</button>}
      <p>Откройте публикацию в канале, внесите правку и сверьте текст перед подтверждением.</p>
      <button type="button" className="secondary" disabled={busy || latest.apiState==='pending'} onClick={()=>save('/confirm')}>Подтвердить изменение в канале</button>
    </> : draft===null ?
      <button type="button" className="secondary" onClick={()=>setDraft(current)}>Предложить правку</button> : <>
        <label>{row.caption?'Новая подпись вложения':'Новая редакция текста'}<textarea value={draft} maxLength={50000} onChange={e=>setDraft(e.target.value)}/></label>
        {row.caption && <small>{captionLength} / 1024 для подписи Telegram</small>}
        {detectSensitivity(draft).length>0&&<label>Основание допуска чувствительных сведений<textarea maxLength={1000} value={disclosure} onChange={e=>setDisclosure(e.target.value)}/></label>}
        <button type="button" className="secondary" disabled={busy || captionLength>1024 || !draft.trim() || draft.trim()===current.trim()} onClick={()=>save('')}>{row.canSend?'Сохранить правку':'Создать ручное задание'}</button>
        <button type="button" disabled={busy} onClick={()=>setDraft(null)}>Отмена</button>
      </>)}
    <PlacementOperations row={row} path={path.replace('/placement-edits','/placement-operations')} canApprove={canApprove}/>
    {error && <small role="alert">{error}</small>}
  </section>
}

export function PlacementEdits({post,canApprove}){
  const path='/posts/'+post.id+'/placement-edits'
  const [rows,setRows]=useState(null),[error,setError]=useState('')
  async function reload(){
    setError('')
    try{setRows(await api(path))}
    catch(e){setError(e.message)}
  }
  return <details onToggle={e=>{if(e.target===e.currentTarget && e.currentTarget.open)reload()}}>
    <summary>Правки опубликованного текста</summary>
    {rows?.map(row=><Edition key={row.revision+'-'+row.channel_id} row={row} path={path} reload={reload} canApprove={canApprove}/>)}
    {rows?.length===0 && <p>Подтверждённых размещений пока нет.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="secondary" onClick={reload}>Обновить список правок</button>
  </details>
}
