import {useEffect,useRef,useState} from 'react'
import {UserPlus} from 'lucide-react'
import {api} from './Access'
import './staff.css'

const labels={admin:'Владелец',administrator:'Администратор',editor:'Редактор',approver:'Согласующий',viewer:'Наблюдатель'}
const notes={
  administrator:'Управляет публикациями, настройками организации и сотрудниками. Подключения и настройки ИИ остаются у владельца.',
  editor:'Создаёт и редактирует материалы организации.',
  approver:'Работает с материалами и может подтверждать готовые публикации.'
}
const choices=owner=>owner?['editor','approver','administrator']:['editor','approver']

function MemberForm({organization,onAdded,onCancel}){
  const [mode,setMode]=useState('invite'),[role,setRole]=useState('editor'),[busy,setBusy]=useState(false),[error,setError]=useState('')
  async function submit(e){
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true);setError('')
    try{
      const suffix={invite:'account-links',new:'members',existing:'members/assign'}[mode]
      const result=await api('/organizations/'+encodeURIComponent(organization.id)+'/'+suffix,'POST',data)
      onAdded(mode==='invite'?'Приглашение для '+data.login+' готово.':
        (mode==='new'?'Создана учётная запись ':'Предоставлен доступ пользователю ')+data.login,result.token)
    }catch(err){setError(err.message)}finally{setBusy(false)}
  }
  return <form className="staff-form" onSubmit={submit}><fieldset disabled={busy} aria-busy={busy||undefined}>
    <legend>Новый доступ</legend>
    <label>Учётная запись<select aria-label="Учётная запись" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="invite">Пригласить по ссылке</option><option value="new">Создать с паролем</option><option value="existing">Подключить существующую</option>
    </select></label>
    <label>Логин сотрудника<input autoFocus name="login" required maxLength={120} autoComplete="off"/></label>
    {mode==='new' && <label>Пароль сотрудника<input name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password"/></label>}
    <label>Роль<select aria-label="Роль" name="role" value={role} onChange={e=>setRole(e.target.value)}>{choices(organization.isOwner).map(key=><option key={key} value={key}>{labels[key]}</option>)}</select></label>
    <p className="staff-hint">{notes[role]}</p>
    {error && <p role="alert">{error}</p>}
    <div className="staff-actions"><button className="primary">{mode==='invite'?'Создать ссылку':mode==='new'?'Создать учётную запись':'Предоставить доступ'}</button>
      <button type="button" className="secondary" onClick={onCancel}>Отмена</button></div>
  </fieldset></form>
}

function Member({person,owner,busy,change,account}){
  const [role,setRole]=useState(person.role)
  useEffect(()=>setRole(person.role),[person.role])
  return <li className="staff-member">
    <div className="staff-identity"><strong>{person.login}</strong><small>{labels[person.role]||person.role}{person.disabled?' · Заблокирован':''}</small></div>
    {person.canManageRole && <div className="staff-role">
      <select aria-label={'Роль '+person.login} value={role} disabled={busy} onChange={e=>setRole(e.target.value)}>
        {person.role==='viewer' && <option value="viewer">{labels.viewer}</option>}
        {choices(owner).map(key=><option key={key} value={key}>{labels[key]}</option>)}
      </select>
      {role!==person.role && <button className="secondary" disabled={busy} onClick={()=>change(person,role)}>Сохранить роль</button>}
    </div>}
    {(person.canManageAccount || person.canManageRole) && <details><summary>Действия с доступом</summary><div className="staff-actions">
      {person.canManageAccount && <>
        {!person.disabled && <button className="secondary" disabled={busy} onClick={()=>account(person,'reset')}>Ссылка для смены пароля</button>}
        <button className="secondary" disabled={busy} onClick={()=>account(person,'revoke-sessions')}>Завершить сеансы</button>
        <button className="secondary" disabled={busy} onClick={()=>account(person,person.disabled?'enable':'disable')}>{person.disabled?'Разблокировать':'Заблокировать'}</button>
      </>}
      {person.canManageRole && <button className="secondary staff-remove" disabled={busy} aria-label={'Отозвать доступ '+person.login}
        onClick={()=>change(person,null)}>Отозвать доступ к организации</button>}
    </div></details>}
  </li>
}

export function Staff({organization}){
  const base='/organizations/'+encodeURIComponent(organization.id)
  const linkField=useRef(null)
  const [tab,setTab]=useState('members'),[adding,setAdding]=useState(false),[data,setData]=useState(null)
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[link,setLink]=useState('')
  useEffect(()=>{
    let live=true
    setError('')
    api(base+'/'+(tab==='members'?'members':'account-links')).then(rows=>{if(live)setData({base,tab,rows})})
      .catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[base,tab,revision])
  function saved(message,token){
    setMessage(message);setLink(token?location.origin+location.pathname+'#access/'+token:'');setRevision(n=>n+1)
  }
  async function copyLink(){
    try{await navigator.clipboard.writeText(link);setMessage('Ссылка скопирована.')}
    catch{linkField.current?.focus();linkField.current?.select();setMessage('Ссылка выделена. Скопируйте её из поля.')}
  }
  async function action(suffix,method,body,message){
    setBusy(true);setError('');setLink('');setMessage('')
    try{const result=await api(base+suffix,method,body);saved(message,result.token)}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function change(person,role){
    if(role===null && !window.confirm('Отозвать доступ '+person.login+' к организации «'+organization.name+'»?'))return
    return action('/members/'+person.id,'PATCH',{previous:person.role,role},role===null?'Доступ к организации отозван.':'Роль сохранена.')
  }
  function account(person,kind){
    const confirms={disable:'Заблокировать вход',enable:'Разблокировать вход','revoke-sessions':'Завершить все сеансы'}
    if(confirms[kind] && !window.confirm(confirms[kind]+' для '+person.login+' во всех организациях?'))return
    return action('/accounts/'+person.id,'POST',{action:kind},kind==='reset'?'Ссылка для смены пароля готова.':'Доступ обновлён.')
  }
  const rows=data?.base===base && data.tab===tab?data.rows:null
  return <section className="staff-page" aria-label="Сотрудники и роли">
    <div className="staff-bar"><nav aria-label="Управление сотрудниками" className="catalog-navigation">
      {[['members','Сотрудники'],['links','Активные ссылки']].map(([key,title])=><button key={key} aria-pressed={tab===key}
        onClick={()=>{setTab(key);setAdding(false);setMessage('');setLink('')}}>{title}</button>)}</nav>
      <button className="primary" aria-expanded={adding} onClick={()=>{setAdding(!adding);setMessage('');setLink('')}}><UserPlus size={16} aria-hidden="true"/>Добавить сотрудника</button></div>
    {adding && <MemberForm organization={organization} onCancel={()=>setAdding(false)} onAdded={(notice,token)=>{
      setAdding(false);setTab(token?'links':'members');saved(notice,token)
    }}/>}
    {message && <p role="status">{message}</p>}
    {link && <div className="staff-link"><label>Одноразовая ссылка · действует один час
      <input ref={linkField} value={link} readOnly onFocus={e=>e.target.select()}/></label>
      <div><button type="button" className="secondary" onClick={copyLink}>Скопировать ссылку</button></div></div>}
    {error && <p role="alert">{error} <button className="secondary" onClick={()=>setRevision(n=>n+1)}>Обновить список</button></p>}
    {rows===null && !error && <p role="status">Загрузка…</p>}
    {rows && (tab==='members'?<ul className="staff-list">{rows.map(person=>
      <Member key={person.id} person={person} owner={organization.isOwner} busy={busy} change={change} account={account}/>)}</ul>:
      rows.length?<ul className="staff-list">{rows.map(row=><li className="staff-member" key={row.id}>
        <div className="staff-identity"><strong>{row.login}</strong><small>{row.role?'Приглашение · '+labels[row.role]:'Смена пароля'} · до {new Date(row.expires_at).toLocaleString('ru-RU')}</small></div>
        {row.canRevoke && <button className="secondary" disabled={busy} onClick={()=>action('/account-links/'+row.id,'DELETE',undefined,'Ссылка отозвана.')}>Отозвать ссылку</button>}
      </li>)}</ul>:<p>Действующих ссылок нет.</p>)}
  </section>
}
