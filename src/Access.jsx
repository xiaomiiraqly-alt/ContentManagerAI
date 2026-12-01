import {recoveryKey} from './editor-recovery'
import {RedeemAccount} from './AccountAccess'
import React, { useEffect, useState } from 'react'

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
    throw Object.assign(new Error(details?message+'. '+details:message),{status:response.status,code:result.code,requestId:result.requestId})
  }
  return result
}

export function Access({ children }) {
  const [mode, setMode] = useState('loading')
  const [error, setError] = useState('')
  const [state, setState] = useState(null)
  async function load() {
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
      setState({workspace,initialPosts})
      setMode('ready')
    } catch (e) {
      setMode(e.status === 401 ? 'login' : 'error')
      if (e.status !== 401) setError(e.message)
    }
  }
  useEffect(() => { load() }, [])
  async function submit(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      if (mode === 'setup') await api('/setup', 'POST', data)
      await api('/session', 'POST', { login: data.login, password: data.password })
      await load()
    } catch (e) { setError(e.message) }
  }
  async function logout() {
    await api('/session','DELETE'); setState(null); setMode('login')
  }
  const accessToken=location.hash.match(/^#access\/([A-Za-z0-9_-]{43})$/)?.[1]
  if(accessToken)return <RedeemAccount token={accessToken} onLogin={load}/>
  if (mode === 'ready' && !state.workspace.organizations.length) return <main className="shell page">
    <h1>Нет доступа к учреждениям</h1>
    <p>Попросите администратора учреждения назначить вам роль.</p>
    <button className="secondary" onClick={load}>Обновить доступ</button>
    <button className="secondary" onClick={logout}>Выйти</button>
  </main>
  if (mode === 'ready') return children({ ...state, logout })
  return <main className="shell page max-w-lg"><h1 className="text-2xl font-bold">Пресс-служба</h1>
    {mode === 'loading' ? <p>Открываем рабочее пространство…</p> :
      mode === 'error' ? <button className="secondary" onClick={load}>Повторить подключение</button> :
      <form onSubmit={submit} className="fields"><h2 className="wide">{mode === 'setup' ? 'Создание администратора' : 'Вход'}</h2>
        {mode === 'setup' && <label className="wide">Ключ установки<input required type="password" name="key" /></label>}
        <label className="wide">Логин<input required autoComplete="username" name="login" /></label>
        <label className="wide">Пароль<input required minLength={12} type="password" name="password" autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} /></label>
        <button className="primary wide">{mode === 'setup' ? 'Создать администратора' : 'Войти'}</button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </main>
}
