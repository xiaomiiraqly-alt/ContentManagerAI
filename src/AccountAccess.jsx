import {useEffect,useState} from 'react'
import {api} from './Access'

export function RedeemAccount({token,onLogin}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  async function submit(event){
    event.preventDefault()
    const {password,confirmation}=Object.fromEntries(new FormData(event.currentTarget))
    if(password!==confirmation){setError('Пароли различаются.');return}
    setBusy(true);setError('')
    try{
      const {login}=await api('/account/redeem','POST',{token,password})
      history.replaceState(null,'',location.pathname+location.search)
      try{await api('/session','POST',{login,password})}finally{await onLogin()}
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <main className="shell page max-w-lg"><h1>Доступ к рабочему пространству</h1>
    <form className="fields" onSubmit={submit}><fieldset disabled={busy} className="wide grid gap-2">
      <label>Новый пароль<input type="password" autoComplete="new-password" minLength={12} maxLength={256} name="password" required/></label>
      <label>Повторите пароль<input type="password" autoComplete="new-password" name="confirmation" required/></label>
      <button className="primary">Сохранить пароль и войти</button>
    </fieldset></form>{error && <p role="alert">{error}</p>}</main>
}

export function PersonalPassword({logout}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  async function submit(event){
    event.preventDefault();const form=event.currentTarget,data=Object.fromEntries(new FormData(form))
    setBusy(true)
    try{await api('/account/password','POST',data);form.reset();await logout()}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <details><summary>Сменить мой пароль</summary>
    <form onSubmit={submit}><fieldset className="grid gap-2" disabled={busy}>
      <label>Текущий пароль<input name="previous" type="password" required autoComplete="current-password"/></label>
      <label>Новый пароль<input name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password"/></label>
      <button className="secondary">Сменить пароль и завершить сеансы</button>
    </fieldset></form>{error && <p role="alert">{error}</p>}</details>
}

export function AccountAdministration({org}){
  const [open,setOpen]=useState(false)
  return <details onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}>
    <summary>Приглашения, пароли и блокировка</summary>
    {open && <EmployeeAccounts key={org} org={org}/>}
  </details>
}
function EmployeeAccounts({org}){
  const base='/organizations/'+encodeURIComponent(org),[links,setLinks]=useState([]),[people,setPeople]=useState([])
  const [revision,setRevision]=useState(0),[link,setLink]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    Promise.all([api(base+'/account-links'),api(base+'/members')]).then(([rows,members])=>{
      if(active){setLinks(rows);setPeople(members.filter(m=>m.role!=='admin'))}
    }).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[base,revision])
  async function run(path,method,data){
    setBusy(true);setError('');setLink('');setNotice('')
    try{
      const value=await api(base+path,method,data)
      if(value.token)setLink(location.origin+location.pathname+'#access/'+value.token)
      setNotice(value.token?'Ссылка действует один час. Передайте её сотруднику по закрытому каналу.':'Изменения сохранены.')
      setRevision(n=>n+1)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <div><form onSubmit={e=>{e.preventDefault();run('/account-links','POST',Object.fromEntries(new FormData(e.currentTarget)))}}>
    <fieldset disabled={busy} className="grid gap-2"><legend>Пригласить нового сотрудника</legend>
      <label>Новый логин<input name="login" required maxLength={120}/></label>
      <label>Права приглашённого<select name="role"><option value="editor">Редактор</option><option value="approver">Согласующий</option></select></label>
      <button className="secondary">Создать одноразовую ссылку</button>
    </fieldset></form>
    {notice && <p role="status">{notice}</p>}
    {link && <label>Одноразовая ссылка<input readOnly value={link} onFocus={e=>e.target.select()}/></label>}
    {links.length>0 && <ul>{links.map(l=><li key={l.id}>{l.login} · {l.role?'Приглашение':'Сброс пароля'} · до {new Date(l.expires_at).toLocaleString('ru-RU')} <button type="button" disabled={busy} onClick={()=>run('/account-links/'+l.id,'DELETE')}>Отозвать</button></li>)}</ul>}
    {people.map(p=><fieldset key={p.id} disabled={busy}><legend>{p.login}{p.disabled?' · заблокирован':''}</legend>
      {!p.disabled && <button type="button" onClick={()=>run('/accounts/'+p.id,'POST',{action:'reset'})}>Создать ссылку восстановления</button>}
      <button type="button" onClick={()=>{if(window.confirm('Завершить все сеансы '+p.login+'?'))run('/accounts/'+p.id,'POST',{action:'revoke-sessions'})}}>Завершить сеансы</button>
      <button type="button" onClick={()=>{if(window.confirm((p.disabled?'Разблокировать ':'Заблокировать ')+p.login+' во всех организациях?'))run('/accounts/'+p.id,'POST',{action:p.disabled?'enable':'disable'})}}>{p.disabled?'Разблокировать':'Заблокировать'}</button>
    </fieldset>)}{error && <p role="alert">{error}</p>}
  </div>
}

export function SecurityJournal({org}){
  const [open,setOpen]=useState(false)
  return <details onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open)}}>
    <summary>Журнал действий и ошибок</summary>{open && <SecurityEntries key={org} org={org}/>}
  </details>
}
function SecurityEntries({org}){
  const [global,setGlobal]=useState(false),[errors,setErrors]=useState(false),[before,setBefore]=useState('')
  const [data,setData]=useState(null),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  useEffect(()=>{
    let live=true; setData(null);setError('')
    const query=new URLSearchParams({global:global?'1':'0',errors:errors?'1':'0',...(before?{before}:{})})
    api('/organizations/'+encodeURIComponent(org)+'/security-log?'+query)
      .then(result=>{if(live)setData(result)}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[org,before,global,errors,revision])
  return <div><label><input type="checkbox" checked={global} onChange={e=>{setGlobal(e.target.checked);setBefore('')}}/> Все системные события</label>
    <label><input type="checkbox" checked={errors} onChange={e=>{setErrors(e.target.checked);setBefore('')}}/> Только ошибки</label>
    <button type="button" onClick={()=>{setBefore('');setRevision(n=>n+1)}}>Последние события</button>
    {error && <p role="alert">{error}</p>}
    {data && (data.events.length?<ol>{data.events.map(row=><li key={row.id}><strong>{row.action}</strong> · {row.http_status}
      {row.details&&<span> · {row.resource} · {row.details.previousRole??'без доступа'} → {row.details.role??'без доступа'}</span>}
      <p>{new Date(row.happened_at).toLocaleString('ru-RU')} · {row.login??'Система'} · {row.request_id}</p></li>)}</ol>:<p>Событий нет.</p>)}
    {data?.more && <button type="button" onClick={()=>setBefore(data.events.at(-1).id)}>Более ранние события</button>}
  </div>
}
