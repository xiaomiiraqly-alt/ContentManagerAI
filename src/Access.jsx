import {recoveryKey} from './editor-recovery'
import {RedeemAccount} from './AccountAccess'
import React, { useEffect, useState } from 'react'
import {ArrowRight, NotebookPen} from 'lucide-react'
import './settings.css'

export async function api(path, method = 'GET', data) {
  const response = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: { 'x-editor-request': '1', ...(/\/(source-search|image-search)$/.test(path)?{Prefer:'respond-async'}:{}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const details=Object.entries(result.fieldErrors??{}).map(([field,messages])=>field+' — '+messages.join(', ')).join('. ')
    const message=result.message || result.error || 'Сервер недоступен'
    throw Object.assign(new Error(details?message+'. '+details:message),{status:response.status,code:result.code,requestId:result.requestId,fieldErrors:result.fieldErrors??{}})
  }
  return result
}

function AccessPage({title,children}) {
  return <div className="access-page sign-in-page">
    <div className="sign-in-sheet">
      <div className="access-wordmark"><NotebookPen size={24} strokeWidth={1.7} aria-hidden="true"/>Пресс-служба</div>
      {title?<main className="access-content"><h1>{title}</h1>{children}</main>:
        <div className="access-content">{children}</div>}
    </div>
  </div>
}

export function Access({ children }) {
  const [mode, setMode] = useState('loading')
  const [error, setError] = useState('')
  const [state, setState] = useState(null)
  const [submitting,setSubmitting]=useState(false)
  async function load(afterLogin=false) {
    setError('')
    try {
      if ((await api('/setup')).required) return setMode('setup')
      const workspace = await api('/workspace')
      let pending
      try{pending=JSON.parse(sessionStorage.getItem(recoveryKey(workspace.user.id)))}catch{}
      const initialPosts=[]
      if(pending?.id && /^[0-9a-f-]{36}$/i.test(pending.id)){
        try{initialPosts.push(await api('/posts/'+pending.id))}
        catch(e){if(e.status!==404)throw e}
      }
      if(['#login','#setup','#access'].includes(location.hash) && workspace.organizations.length){
        history.replaceState(null,'',location.pathname+location.search)
      }
      const startToday=!location.hash || (afterLogin===true && location.hash==='#calendar')
      setState({workspace,initialPosts,startToday})
      setMode('ready')
    } catch (e) {
      setMode(e.status === 401 ? 'login' : 'error')
      if (e.status !== 401) setError(e instanceof TypeError?'Не удалось подключиться к серверу. Проверьте соединение и повторите попытку.':e.message)
    }
  }
  useEffect(() => { load() }, [])
  async function submit(event) {
    event.preventDefault()
    if(submitting)return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    setSubmitting(true);setError('')
    try {
      if (mode === 'setup') {
        await api('/setup', 'POST', data)
        setMode('login')
      }
      await api('/session', 'POST', { login: data.login, password: data.password })
      await load(true)
    } catch (e) { setError(e instanceof TypeError?'Не удалось подключиться к серверу. Проверьте соединение и повторите попытку.':e.message) }
    finally{setSubmitting(false)}
  }
  async function logout() {
    await api('/session','DELETE'); history.replaceState(null,'',location.pathname+location.search);setState(null);setMode('login')
  }
  const accessToken=location.hash.match(/^#access\/([A-Za-z0-9_-]{43})$/)?.[1]
  if(accessToken)return <AccessPage><RedeemAccount token={accessToken} onLogin={load}/></AccessPage>
  if (mode === 'ready' && !state.workspace.organizations.length) return <AccessPage title="Нет доступных организаций">
    <p>Этой учётной записи пока не назначен доступ ни к одной организации.</p>
    <div className="access-actions"><button className="primary" onClick={load}>Обновить доступ</button>
      <button className="secondary" onClick={logout}>Выйти</button></div>
  </AccessPage>
  if (mode === 'ready') return children({ ...state, logout })
  const titles={setup:'Создание учётной записи владельца',login:'Вход',error:'Ошибка подключения',loading:'Загрузка'}
  return <AccessPage title={titles[mode]}>
    {mode === 'loading' ? <p>Открываем рабочее пространство…</p> :
      mode === 'error' ? <button className="secondary" onClick={load}>Повторить подключение</button> :
      <form onSubmit={submit} className="fields">
        {mode === 'setup' && <><p className="wide">После создания учётной записи откроется календарь. Организации и каналы можно добавить в настройках.</p>
          <label className="wide">Ключ установки<input required type="password" name="key" /></label></>}
        <label className="wide">Логин<input required autoComplete="username" name="login" /></label>
        <label className="wide">Пароль<input required minLength={12} type="password" name="password" autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} /></label>
        <button className="primary wide" disabled={submitting}>{submitting?(mode==='setup'?'Создаём учётную запись…':'Входим…'):mode === 'setup' ? 'Создать владельца' : 'Войти'}<ArrowRight size={17} aria-hidden="true"/></button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </AccessPage>
}
