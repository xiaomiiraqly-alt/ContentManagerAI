import React, { useEffect, useState } from 'react'
import { api } from './Access'
import { platforms } from './calendar'
import { taskLabels } from './editorial-tasks'

const kinds = {
  'openai-compatible': 'OpenAI-совместимый API', groq: 'Groq', zai: 'Z.AI',
  openrouter: 'OpenRouter', gemini: 'Gemini', cloudflare: 'Cloudflare Workers AI',
  comfyui:'ComfyUI', 'local-cli':'Локальный обработчик', ollama: 'Ollama', 'llama.cpp': 'llama.cpp', searxng: 'SearXNG', tavily: 'Tavily', exa: 'Exa',
}
const modelControls={temperature:['Температура',0,2,0.1],contextTokens:['Контекст, токенов',128,2000000,1],outputTokens:['Ответ, до токенов',1,131072,1],
  concurrency:['Одновременных запросов',1,1000,1],requestsMinute:['Запросы за минуту',0,1000000000,1],requestsDay:['Запросы за сутки',0,1000000000,1],
  tokensMinute:['Токены за минуту',0,1000000000,1],tokensDay:['Токены за сутки',0,1000000000,1]}
const operations = {
  ...taskLabels,
  vision:'Анализ фото и видео',ocr:'Распознавание текста',asr:'Распознавание речи','image-generation':'Синтез изображений','video-generation':'Синтез видео',
  generate: 'Генерация текста', adapt: 'Адаптация', hashtags: 'Хештеги', revise: 'Правка',
  embeddings: 'Смысловой поиск по документам', review: 'Рецензия', 'process-step': 'Этап сценария', 'feed-topics': 'Подбор тем', search: 'Поиск', 'image-search': 'Поиск фотографий',
}

function newProvider() {
  return { id: crypto.randomUUID(), revision: 0, name: '', kind: 'openai-compatible', baseUrl: '',
    local: false, enabled: false, freeConfirmed: false, keyAlias: '', requestLimit: 0, windowSeconds: 86400, routes: [] }
}

function Flag({ children, checked, onChange }) {
  return <label className="channel-choice"><input type="checkbox" checked={checked}
    onChange={event => onChange(event.target.checked)}/>{children}</label>
}

function quotaWindow(seconds) {
  if (seconds % 86400 === 0) return (seconds / 86400) + ' дн.'
  if (seconds % 3600 === 0) return (seconds / 3600) + ' ч.'
  if (seconds % 60 === 0) return (seconds / 60) + ' мин.'
  return seconds + ' с'
}

function Quota({ row }) {
  return <p>Лимит за {quotaWindow(row.windowSeconds)} — {row.requestLimit}.
    {' '}{row.used == null ? 'Расход пока неизвестен.' :
      'Учтено шлюзом ' + row.used + ', осталось ' + Math.max(0, row.requestLimit - row.used) + '.'}
    {row.resetsAt && ' Сброс окна ' + new Date(row.resetsAt).toLocaleString('ru-RU') + '.'}</p>
}

function ProviderEditor({ initial, save, close, busy }) {
  const [form, setForm] = useState(initial)
  const [routes, setRoutes] = useState(() => initial.routes.map(route => ({ ...route, uiKey: crypto.randomUUID() })))
  const [error, setError] = useState('')
  const [selectedModel,setSelectedModel]=useState('')
  const options=form.modelOptions||{}
  const controls=selectedModel?options.byModel?.[selectedModel]||{}:options
  const numeric=values=>Object.fromEntries(Object.keys(modelControls).filter(k=>values?.[k]!=null && values[k]!=='').map(k=>[k,Number(values[k])]))
  const field = (name, value) => setForm(previous => ({ ...previous, [name]: value }))
  const editRoute = (key, name, value) => setRoutes(previous =>
    previous.map(route => route.uiKey === key ? { ...route, [name]: value } : route))
  async function submit(event) {
    event.preventDefault()
    let url
    try { url = new URL(form.baseUrl) } catch { setError('Введите полный адрес API.'); return }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      setError('Укажите адрес HTTP(S) без логина, пароля, параметров и фрагмента.'); return
    }
    if (!form.local && url.protocol !== 'https:') { setError('Для внешнего сервиса укажите адрес HTTPS.'); return }
    if (new Set(routes.map(route => JSON.stringify([route.operation.trim(), route.model.trim()]))).size !== routes.length) {
      setError('Каждая пара операции и модели должна встречаться только один раз.'); return
    }
    const { name, kind, baseUrl, local, enabled, freeConfirmed, keyAlias, revision } = form
    setError('')
    await save(initial.id, { name: name.trim(), kind, baseUrl: baseUrl.trim(), local, enabled, freeConfirmed,
      keyAlias: local ? '' : keyAlias.trim(), revision, requestLimit: Number(form.requestLimit), windowSeconds: Number(form.windowSeconds),
      modelOptions:{...numeric(options),quotaAccount:options.quotaAccount||'',tariffSource:options.tariffSource||undefined,
        checkedOn:options.checkedOn||undefined,remainingUsd:options.remainingUsd==null||options.remainingUsd===''?undefined:Number(options.remainingUsd),
        byModel:Object.fromEntries(routes.map(r=>r.model.trim()).filter(m=>m&&options.byModel?.[m]).map(m=>[m,numeric(options.byModel[m])]))},
      routes: routes.map(route => ({ operation: route.operation.trim(), model: route.model.trim(), priority: Number(route.priority),
        allowExternal: (!local || kind === 'searxng') && route.allowExternal, freeConfirmed: route.freeConfirmed })) })
  }
  const sameSecret = form.keyAlias === initial.keyAlias && form.baseUrl === initial.baseUrl
  return <form className="fields" onSubmit={submit}><fieldset disabled={busy}>
    <legend>{initial.revision ? 'Настройки поставщика' : 'Новый поставщик'}</legend>
    <label>Название<input required maxLength={120} value={form.name} onChange={e => field('name', e.target.value)}/></label>
    <label>Тип подключения<select value={form.kind} onChange={e => field('kind', e.target.value)}>
      {Object.entries(kinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <label>Адрес API<input type="url" required value={form.baseUrl} onChange={e => field('baseUrl', e.target.value)}/></label>
    <label>Место обработки<select value={form.local ? 'local' : 'external'} onChange={e => field('local', e.target.value === 'local')}>
      <option value="local">Локальный сервер</option><option value="external">Внешний сервис</option>
    </select></label>
    <Flag checked={form.enabled} onChange={value => field('enabled', value)}>Включить поставщика</Flag>
    <Flag checked={form.freeConfirmed} onChange={value => field('freeConfirmed', value)}>Бесплатное использование поставщика подтверждено</Flag>
    <label>Лимит запросов за окно<input type="number" min="0" max="1000000000" step="1" required value={form.requestLimit}
      onChange={e => field('requestLimit', e.target.value)}/><small>Ноль блокирует новые запросы.</small></label>
    <label>Длительность окна в секундах<input type="number" min="1" max="31536000" step="1" required value={form.windowSeconds}
      onChange={e => field('windowSeconds', e.target.value)}/></label>
    {form.local && <p>Для локальной обработки используйте адрес обратной связи или адрес локального сервера, разрешённый администратором VPS.</p>}
    {!form.local && <label>Псевдоним серверного секрета<input value={form.keyAlias} pattern="[A-Z][A-Z0-9_]{0,39}" maxLength={40}
      placeholder="Например, EDITORIAL" onChange={e => field('keyAlias', e.target.value)}/>
      <small>Значение ключа хранится на сервере. Здесь указывается только псевдоним.</small></label>}
    {!form.local && initial.keyRef && sameSecret && <p>Переменная сервера <code style={{overflowWrap:'anywhere'}}>{initial.keyRef}</code>.
      {' '}{initial.keyConfigured ? 'Ключ настроен.' : 'Ключ пока не настроен.'}</p>}
    {!form.local && form.keyAlias && (!initial.keyRef || !sameSecret) && <p>Имя переменной появится после сохранения.</p>}
    {initial.originRef && form.baseUrl === initial.baseUrl && form.kind === initial.kind && form.local === initial.local && <p>
      Разрешение серверного адреса — {initial.originApproved ? 'подтверждено' : 'ожидает настройки на VPS'}.
      {' '}Переменная <code style={{overflowWrap:'anywhere'}}>{initial.originRef}</code>.</p>}
    <details><summary>Параметры модели и дополнительные лимиты</summary>
      <label>Общий аккаунт квоты<input maxLength={80} value={options.quotaAccount||''} onChange={e=>field('modelOptions',{...options,quotaAccount:e.target.value})}/><small>Одинаковое имя объединяет минутные, суточные и параллельные лимиты подключений общего каталога.</small></label>
      {!form.local && <>
        <label>Источник тарифа<input type="url" pattern="https://.*" value={options.tariffSource||''} onChange={e=>field('modelOptions',{...options,tariffSource:e.target.value})}/></label>
        <label>Дата ручной сверки<input type="date" value={options.checkedOn||''} onChange={e=>field('modelOptions',{...options,checkedOn:e.target.value})}/></label>
        <label>Проверенный остаток, USD<input type="number" step="any" min="0" value={options.remainingUsd??''} onChange={e=>field('modelOptions',{...options,remainingUsd:e.target.value})}/></label>
      </>}
      <label>Область параметров<select value={selectedModel} onChange={e=>setSelectedModel(e.target.value)}><option value="">Всё подключение</option>
        {[...new Set(routes.map(r=>r.model.trim()).filter(Boolean))].map(m=><option key={m}>{m}</option>)}</select></label>
      {Object.entries(modelControls).map(([key,[label,min,max,step]])=><label key={key}>{label}<input type="number" min={min} max={max} step={step}
        value={controls[key]??''} onChange={e=>field('modelOptions',selectedModel?{...options,byModel:{...options.byModel,[selectedModel]:{...controls,[key]:e.target.value}}}:{...options,[key]:e.target.value})}/></label>)}
    </details>
    <h4>Модели и поддерживаемые операции</h4>
    <p>Общий порядок применяется к каналам без назначенной модели. Сначала используются локальные модели. Меньший номер означает более высокий приоритет.</p>
    {routes.map(route => <fieldset key={route.uiKey}><legend>{operations[route.operation] || route.operation || 'Операция'}</legend>
      <label>Код операции<input list={'ai-operations-' + initial.id} required pattern="[a-z][a-z0-9\-]*" value={route.operation}
        onChange={e => editRoute(route.uiKey, 'operation', e.target.value)}/></label>
      <label>{['search','image-search'].includes(route.operation) ? 'Профиль поиска' : 'Модель'}<input required maxLength={200} value={route.model} onChange={e => editRoute(route.uiKey, 'model', e.target.value)}/></label>
      <label>Приоритет<input type="number" min="0" max="10000" step="1" required value={route.priority} onChange={e => editRoute(route.uiKey, 'priority', e.target.value)}/></label>
      <Flag checked={route.freeConfirmed} onChange={value => editRoute(route.uiKey, 'freeConfirmed', value)}>Бесплатная модель подтверждена</Flag>
      {(!form.local || form.kind === 'searxng') && <Flag checked={route.allowExternal} onChange={value => editRoute(route.uiKey, 'allowExternal', value)}>Разрешить передачу общедоступных данных для этой операции</Flag>}
      <button type="button" className="secondary" onClick={() => setRoutes(rows => rows.filter(row => row.uiKey !== route.uiKey))}>Убрать модель для этой операции</button>
    </fieldset>)}
    <datalist id={'ai-operations-' + initial.id}>{Object.entries(operations).map(([id, title]) =>
      <option key={id} value={id}>{title}</option>)}</datalist>
    <button type="button" className="secondary" disabled={routes.length >= 100} onClick={() => setRoutes(rows => [...rows, {
      uiKey: crypto.randomUUID(), operation: '', model: '', priority: 10, freeConfirmed: false, allowExternal: false,
    }])}>Добавить операцию и модель</button>
    {!form.local && <p>Для внешней передачи требуется отдельное разрешение на конкретный запрос в редакторе. По умолчанию передача закрыта, в том числе для этапов сценария.</p>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" type="submit">Сохранить поставщика</button>{' '}
    <button className="secondary" type="button" onClick={close}>Закрыть форму</button>
  </fieldset></form>
}

function ProviderSettings() {
  const [diagnostics,setDiagnostics]=useState({})
  const [rows, setRows] = useState(null)
  const [initial, setInitial] = useState(null)
  const [activity, setActivity] = useState('')
  const busy = Boolean(activity)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const base = '/ai/providers'
  const [removing, setRemoving] = useState(null)
  async function refresh() {
    setActivity('Обновляем расход и список поставщиков…'); setError('')
    try { const data = await api(base); setRows(data.providers) }
    catch (failure) { setError(failure.message) }
    finally { setActivity('') }
  }
  async function save(id, body) {
    setActivity('Сохраняем настройки поставщика…'); setError(''); setNotice('')
    try {
      await api(base + '/' + id, 'PUT', body)
      setInitial(null); setNotice('Настройки поставщика сохранены.')
      await refresh()
    } catch (failure) {
      setError(failure.status === 409 ? failure.message + ' Обновите список и откройте актуальную версию. Введённые данные пока остаются в форме.' : failure.message)
    } finally { setActivity('') }
  }
  async function remove(row) {
    setActivity('Удаляем поставщика…'); setError(''); setNotice('')
    try {
      await api(base + '/' + row.id, 'DELETE', {revision:row.revision})
      setRemoving(null); setNotice('Поставщик удалён из каталога.')
      await refresh()
    } catch (failure) { setError(failure.message) }
    finally { setActivity('') }
  }
  useEffect(() => { refresh() }, [])
  return <details open>
    <summary>Поставщики ИИ и бесплатные квоты</summary>
    <p>Free Only действует для всех организаций. При исчерпании лимита используется разрешённый бесплатный резерв или задача откладывается.</p>
    <button type="button" className="secondary" disabled={busy} onClick={refresh}>Обновить расход и список</button>
    {busy && <p role="status">{activity}</p>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {rows?.length === 0 && <p>Поставщики пока не настроены.</p>}
    {rows?.map(row => <section key={row.id}><h4>{row.name}</h4>
      <p>{kinds[row.kind]} · {row.local ? 'Локальный сервер' : 'Внешний сервис'} · {row.enabled ? 'Включён' : 'Выключен'}</p>
      <Quota row={row}/>
      {row.accountSnapshot && <details><summary>Последняя сверка поставщика</summary>
        <p>{new Date(row.accountSnapshot.limitsCheckedAt||row.accountSnapshot.chargeCheckedAt||row.accountSnapshot.checkedAt).toLocaleString('ru-RU')}</p>
        {Object.entries(row.accountSnapshot.limits||{}).map(([field,value])=><p key={field}>{field} · {value}</p>)}
        {row.accountSnapshot.lastChargeUsd!=null && <p>Поставщик сообщил стоимость последнего запроса · {row.accountSnapshot.lastChargeUsd} USD</p>}
        {row.accountSnapshot.positiveChargeUsd>0 && <p role="alert">Поставщик сообщил списание {row.accountSnapshot.positiveChargeUsd} USD. Внешние вызовы заблокированы до проверки и обновления настроек.</p>}
        {row.accountSnapshot.modelPrices?.map(p=><p key={p.model}>{p.model} · USD за токен ввода {p.inputUsdPerToken}, вывода {p.outputUsdPerToken}</p>)}
        {row.accountSnapshot.account && <p>Остаток ключа, USD · {row.accountSnapshot.account.remainingUsd??'не задан'}</p>}</details>}
      <button type="button" className="secondary" disabled={busy} onClick={async()=>{
        setActivity('Проверяем подключение…');setError('')
        try{const response=await api(base+'/'+row.id+'/models','POST',{});setDiagnostics(old=>({...old,[row.id]:response}))}
        catch(e){setError(e.message)}finally{setActivity('')}
      }}>Проверить подключение и доступные модели</button>
      {diagnostics[row.id] && <details open><summary>Каталог поставщика · {new Date(diagnostics[row.id].checkedAt).toLocaleString('ru-RU')}</summary>
        <p>{diagnostics[row.id].models.join(', ')||'Пустой каталог'}</p>
        <p>{diagnostics[row.id].missing.length?'Назначенные модели отсутствуют: '+diagnostics[row.id].missing.join(', '):'Все назначенные модели присутствуют.'}</p>
        {diagnostics[row.id].account?<p>Бесплатный аккаунт: {String(diagnostics[row.id].account.freeTier??'неизвестно')}. Остаток лимита ключа, USD: {diagnostics[row.id].account.remainingUsd??'не задан'}. Расход, USD: {diagnostics[row.id].account.spentUsd??'неизвестен'}.</p>:<p>Поставщик не подтвердил тариф или денежный остаток этим API.</p>}
      </details>}
      <button type="button" className="secondary" disabled={busy || !!initial || !!removing} onClick={() => {setNotice(''); setInitial(row)}}>Настроить {row.name}</button>
      {removing?.id===row.id?<div>
        <p>Удалить {row.name} из общего каталога?</p>
        <button type="button" className="secondary" disabled={busy} onClick={()=>remove(row)}>Подтвердить удаление</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>setRemoving(null)}>Отмена</button>
      </div>:<button type="button" className="secondary" disabled={busy || !!initial || !!removing} onClick={()=>setRemoving(row)}>Удалить {row.name}</button>}
    </section>)}
    {rows && !initial && <button type="button" className="secondary" disabled={busy || !!removing} onClick={() => {setNotice(''); setInitial(newProvider())}}>Добавить поставщика</button>}
    {initial && <ProviderEditor key={initial.id} initial={initial} save={save} close={() => setInitial(null)} busy={busy}/>}
  </details>
}

export function FreeAiProviders() {
  return <ProviderSettings/>
}

export function AiChannelRoutes({ organization, canManageCatalog }) {
  const base='/organizations/'+encodeURIComponent(organization.id)+'/ai-channel-routes'
  const [catalog,setCatalog]=useState(null)
  const [channelId,setChannelId]=useState('')
  const [operation,setOperation]=useState('generate')
  const [selection,setSelection]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const channel=catalog?.channels.find(row=>row.id===channelId) || catalog?.channels[0]
  const assigned=catalog?.assignments.find(row=>row.channelId===channel?.id && row.operation===operation)
  const channelOperations=['generate','adapt','hashtags','revise','review',...Object.keys(taskLabels)]
  const choices=(catalog?.providers??[]).flatMap(provider=>provider.routes
    .filter(route=>route.operation===operation)
    .map(route=>({providerId:provider.id,model:route.model,label:provider.name+' · '+route.model})))
  const modelValue=row=>row?JSON.stringify([row.providerId,row.model]):''
  const value=selection??modelValue(assigned)
  async function refresh(){
    setBusy(true);setError('')
    try{setCatalog(await api(base))}
    catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  async function save(event){
    event.preventDefault()
    if(!channel || busy || value===modelValue(assigned))return
    const chosen=choices.find(row=>modelValue(row)===value)
    if(value && !chosen)return
    const assignment={channelId:channel.id,operation,providerId:chosen?.providerId??null,...(chosen?{model:chosen.model}:{})}
    setBusy(true);setError('');setNotice('')
    try{
      await api(base,'PUT',assignment)
      setCatalog(previous=>({...previous,assignments:[
        ...previous.assignments.filter(row=>row.channelId!==channel.id || row.operation!==operation),
        ...(chosen?[assignment]:[])
      ]}))
      setSelection(null);setNotice('Настройки канала сохранены.')
    }catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  useEffect(()=>{refresh()},[base])
  return <details open>
    <summary>Модели по каналам</summary>
    <p>Выберите канал и операцию. Одинаковую модель можно использовать в нескольких каналах.</p>
    {canManageCatalog && <a href="#settings/ai-models">Открыть общий каталог моделей</a>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!catalog && (busy?<p role="status">Загружаем настройки…</p>:
      <button type="button" className="secondary" onClick={refresh}>Повторить загрузку</button>)}
    {catalog && !channel && <p>Добавьте канал в настройках организации.</p>}
    {channel && <form className="fields" onSubmit={save}><fieldset disabled={busy}>
      <legend>Назначение модели</legend>
      <label>Канал<select value={channel.id} onChange={event=>{
        setChannelId(event.target.value);setSelection(null);setNotice('')
      }}>
        {catalog.channels.map(row=><option key={row.id} value={row.id}>{row.name && row.name!==row.platform ? row.name : platforms[row.platform] || row.platform}</option>)}
      </select></label>
      <label>Операция<select value={operation} onChange={event=>{
        setOperation(event.target.value);setSelection(null);setNotice('')
      }}>
        {channelOperations.map(key=><option key={key} value={key}>{operations[key]}</option>)}
      </select></label>
      <label>Модель<select value={value} onChange={event=>setSelection(event.target.value)}>
        <option value="">По общему приоритету</option>
        {assigned && !choices.some(row=>modelValue(row)===modelValue(assigned)) &&
          <option value={modelValue(assigned)} disabled>{assigned.model} · недоступна</option>}
        {choices.map(row=><option key={modelValue(row)} value={modelValue(row)}>{row.label}</option>)}
      </select></label>
      {!choices.length && <p>Для этой операции пока нет моделей в общем каталоге.</p>}
      <p>Для каналов с разными назначениями запускайте операцию отдельно по каждому каналу.</p>
      <button className="primary" type="submit" disabled={value===modelValue(assigned)}>Сохранить модель канала</button>
    </fieldset></form>}
  </details>
}