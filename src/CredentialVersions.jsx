import {useState} from 'react'
import {api} from './Access'

export function CredentialVersions({org}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[values,setValues]=useState({}),[busy,setBusy]=useState(false)
  const base='/organizations/'+encodeURIComponent(org)+'/managed-credentials'
  async function load(){try{setData(await api(base));setError('')}catch(e){setError(e.message)}}
  async function change(r,action){
    setBusy(true)
    try{await api(base+'/'+r.alias,'PUT',{action,revision:r.revision,...(action==='stage'?{value:values[r.alias]}:{})})
      setValues(prev=>({...prev,[r.alias]:''}));await load()}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <details onToggle={e=>{if(e.currentTarget.open)load();else setValues({})}}><summary>Ротация ключей подключений</summary>
    {error&&<p role="alert">{error}</p>}
    {data&&!data.enabled&&<p>Для ротации оператору нужно подключить мастер-ключ на сервере.</p>}
    {data&&!data.credentials.length&&<p>Оператор ещё не выбрал подключения для ротации.</p>}
    {data?.credentials.map(r=><fieldset key={r.alias} disabled={busy||!data.enabled}><legend>{r.alias}</legend>
      <p>{r.revoked?'Ключ отозван':r.configured?'Подключение настроено':'Ключ отсутствует'}{r.active?' · версия '+r.active:''}</p>
      <label>Новый ключ<input type="password" autoComplete="new-password" value={values[r.alias]??''} onChange={e=>setValues(prev=>({...prev,[r.alias]:e.target.value}))}/></label>
      <button type="button" disabled={!values[r.alias]} onClick={()=>change(r,'stage')}>Подготовить версию</button>
      {r.staged&&<button type="button" onClick={()=>change(r,'activate')}>Активировать версию {r.staged}</button>}
      {r.configured&&<button type="button" onClick={()=>{if(window.confirm('Отозвать активный ключ этого подключения?'))change(r,'revoke')}}>Отозвать ключ</button>}
      <ol>{r.history.map(h=><li key={h.revision}>{new Date(h.at).toLocaleString('ru-RU')} · {({stage:'Подготовлен',activate:'Активирован',revoke:'Отозван'})[h.action]} · {h.version}</li>)}</ol>
    </fieldset>)}</details>
}
