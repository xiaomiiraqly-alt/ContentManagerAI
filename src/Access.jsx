import React, { useEffect, useState } from 'react'

export async function api(path, method = 'GET', data) {
  const response = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: { 'x-editor-request': '1', ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'Сервер недоступен'), { status: response.status })
  return result
}

export function Access({ children }) {
  const [mode, setMode] = useState('loading')
  const [error, setError] = useState('')
  const [state, setState] = useState(null)
  const [submitting,setSubmitting]=useState(false)
  async function load() {
    setError('')
    try {
      if ((await api('/setup')).required) return setMode('setup')
      const workspace = await api('/workspace')
      setState({ workspace, initialPosts: await api('/posts') })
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
      await load()
    } catch (e) { setError(e instanceof TypeError?'Не удалось подключиться к серверу. Проверьте соединение и повторите попытку.':e.message) }
    finally{setSubmitting(false)}
  }
  async function logout() {
    await api('/session','DELETE'); setState(null); setMode('login')
  }
  if (mode === 'ready' && !state.workspace.organizations.length) return <main className="shell page">
    <h1>Нет доступных организаций</h1>
    <p>Этой учётной записи пока не назначен доступ ни к одной организации.</p>
    <button className="secondary" onClick={load}>Обновить доступ</button>
    <button className="secondary" onClick={logout}>Выйти</button>
  </main>
  if (mode === 'ready') return children({ ...state, logout })
  return <main className="shell page max-w-lg"><h1 className="text-2xl font-bold">Пресс-служба</h1>
    {mode === 'loading' ? <p>Открываем рабочее пространство…</p> :
      mode === 'error' ? <button className="secondary" onClick={load}>Повторить подключение</button> :
      <form onSubmit={submit} className="fields"><h2 className="wide">{mode === 'setup' ? 'Создание администратора' : 'Вход'}</h2>
        {mode === 'setup' && <><p className="wide">После создания учётной записи откроется календарь. Организации и каналы можно настроить в меню разделов.</p>
          <label className="wide">Ключ установки<input required type="password" name="key" /></label></>}
        <label className="wide">Логин<input required autoComplete="username" name="login" /></label>
        <label className="wide">Пароль<input required minLength={12} type="password" name="password" autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} /></label>
        <button className="primary wide" disabled={submitting}>{submitting?(mode==='setup'?'Создаём учётную запись…':'Входим…'):mode === 'setup' ? 'Создать администратора' : 'Войти'}</button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </main>
}
