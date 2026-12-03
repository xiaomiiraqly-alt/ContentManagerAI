import {compareSources} from './source-comparison'
import {EditorialContext} from './EditorPrompts'
import {taskLabels} from './editorial-tasks'
import {knowledgePageUrl} from './KnowledgeSourcePicker'
import {SourcePage} from './SourcePage'
import {useEffect, useRef, useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

const states = {waiting:'Ожидает', paused:'На паузе', running:'Выполняется', done:'Готово', failed:'Ошибка', cancelled:'Отменён'}
const actions = {...taskLabels,generate:'Генерация текста', adapt:'Адаптация', revise:'Правка фрагмента', review:'Рецензия',
  'image-search':'Поиск фотографий', search:'Поиск источников', hashtags:'Подбор хештегов', 'feed-topics':'Подбор тем'}
const date = value => new Date(value).toLocaleString('ru-RU')

export function PublicAiPermission({checked, blocked, disabled, onChange}) {
  return <label className="wide channel-choice"><input type="checkbox" checked={!blocked && checked}
    disabled={blocked || disabled} onChange={event => onChange(event.target.checked)}/>
    {blocked ? 'Только локальный ИИ для запроса с источниками или расхождением' :
      'Разрешить бесплатный внешний ИИ для следующего запроса'}</label>
}

export function confirmPublicAi(action, fields) {
  return window.confirm((actions[action] || action) + '. В запрос войдут ' + fields +
    '. Подтверждаете, что все эти сведения общедоступны и разрешены к передаче бесплатному внешнему поставщику для этого запроса?')
}

function safeLink(value) {
  try {
    const url = new URL(value)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {}
  return null
}

export function SearchResults({organization, value, onSelect, selectionBlocked}) {
  const [pages,setPages]=useState(null),[checking,setChecking]=useState(false),[notice,setNotice]=useState('')
  async function comparePages(){
    setChecking(true);setNotice('');const found=[],failed=[]
    try{
      for(const row of (value.results||[]).slice(0,10)){
        if(!safeLink(row.url)?.startsWith('https://'))continue
        try{
          const source=await api('/organizations/'+encodeURIComponent(organization)+'/source-pages','POST',{url:row.url,allowExternal:true})
          found.push({...row,excerpt:source.text,snapshotId:source.id})
        }catch(e){failed.push(row.title+' — '+e.message)}
      }
      setPages({original:value,rows:found});setNotice('Сохранено первоисточников: '+found.length+(failed.length?'. Недоступны: '+failed.join(', '):''))
    }finally{setChecking(false)}
  }
  const compared=pages?.original===value?pages.rows:value.results||[],conflicts=compareSources(compared)
  return <section aria-label="Результаты поиска источников">
    {value.provider && <p>Поставщик · {value.provider}</p>}
    {!value.results?.length && <p>Источников по этой фразе не найдено.</p>}
    {value.results?.length>1 && <button type="button" className="secondary" disabled={checking} onClick={comparePages}>Открыть сайты всех результатов и сверить первоисточники</button>}
    {notice && <p role="status">{notice}</p>}{pages?.original===value && !conflicts.length && <small>В сравниваемых фрагментах числовых расхождений и противоположных формулировок не найдено.</small>}
    {conflicts.map((hit,i)=><details key={i}><summary>Возможное расхождение · {hit.reason}</summary>
      <blockquote>{hit.left}</blockquote><a href={safeLink(compared[hit.first].url)} target="_blank" rel="noreferrer">Первый источник</a>
      <blockquote>{hit.right}</blockquote><a href={safeLink(compared[hit.second].url)} target="_blank" rel="noreferrer">Второй источник</a></details>)}
    <ul>{value.results?.map((row, index) => {
      const href = safeLink(row.url)
      return <li key={String(row.url)+index} className="my-2">
        {href ? <a href={href} target="_blank" rel="noopener noreferrer">{row.title || row.url}</a> : <strong>{row.title}</strong>}
        {row.date && <p>{row.date}</p>}<p>{row.excerpt}</p>
        {href?.startsWith('https://') && <SourcePage organization={organization} url={href} date={row.date}
          onSelect={onSelect} selectionBlocked={selectionBlocked}/>}
        {onSelect && href && <button className="secondary" type="button" disabled={selectionBlocked}
          onClick={() => onSelect(row)}>Перенести в поля источника</button>}
      </li>
    })}</ul>
    {selectionBlocked && value.results?.length > 0 && <small>Прикрепите текущую выдержку или очистите поля, чтобы перенести другую.</small>}
  </section>
}

export function ImageResults({value, onSelect, selectionBlocked}) {
  return <section aria-label="Найденные фотографии">
    {value.provider && <p>Поставщик · {value.provider}</p>}
    {!value.results?.length && <p>Фотографии по этой фразе не найдены.</p>}
    <ul>{value.results?.map((row, index) => {
      const source = safeLink(row.url), image = safeLink(row.imageUrl)
      return <li key={index}><strong>{row.title || 'Фотография'}</strong>
        <p>{row.author || 'Автор не указан'} · {row.terms || 'Условия использования не указаны'}</p>
        {source && <a href={source} target="_blank" rel="noopener noreferrer">Открыть источник</a>}{' '}
        {image && <a href={image} target="_blank" rel="noopener noreferrer">Открыть изображение</a>}{' '}
        {onSelect && source && <button className="secondary" type="button" disabled={selectionBlocked}
          onClick={() => onSelect(row)}>Выбрать фотографию для заполнения атрибуции</button>}
      </li>
    })}</ul>
  </section>
}

function ReviewEvidence({number,source,organization}) {
  const ref=source?.knowledgeRef
  const path=ref && knowledgePageUrl(organization,ref)
  return <details>
    <summary>Источник № {number}</summary>
    {source ? <><time dateTime={source.date}>{source.date}</time><blockquote>{source.excerpt}</blockquote>
      {path && <><a href={path} target="_blank" rel="noopener noreferrer">Открыть редакцию {ref.revision}, страницу или часть {ref.page}</a>{' · '}<a href={path+'/original'}>Скачать оригинал редакции {ref.revision}</a></>}</> :
      <p>Выдержка отсутствует в сохранённом запросе.</p>}
  </details>
}

function Result({organization, action, value, onSelect, selectionBlocked}) {
  if (!value) return <p>Результат пока недоступен.</p>
  if (action === 'image-search') return <ImageResults value={value} onSelect={onSelect} selectionBlocked={selectionBlocked}/>
  if (Array.isArray(value.results)) return <SearchResults organization={organization} value={value} onSelect={onSelect} selectionBlocked={selectionBlocked}/>
  return <div aria-label="Результат запроса" className="whitespace-pre-wrap">
    <EditorialContext value={value.editorialContext}/>
    {value.sections && Object.entries(value.sections).map(([label,body])=><section key={label}><strong>{label}</strong><p>{body}</p></section>)}
    {value.body && <><strong>Текст</strong><p>{value.body}</p></>}
    {Object.entries(value.versions || {}).map(([channel, body]) =>
      <div key={channel}><strong>{platforms[channel] || channel}</strong><p>{body}</p></div>)}
    {value.hashtags?.length > 0 && <p>{value.hashtags.join(' ')}</p>}
    {value.findings && (value.findings.length ? <ul>{value.findings.map((item, index) =>
      <li key={index}><blockquote>{item.quote}</blockquote><p>{item.comment}</p>
        {item.source && <ReviewEvidence number={item.source} source={value.evidence?.[item.source-1]} organization={organization}/>}</li>)}</ul> : <p>Замечаний нет.</p>)}
    {value.suggestions && (value.suggestions.length ? <ul>{value.suggestions.map((item, index) =>
      <li key={index}><strong>{item.title}</strong><p>{item.angle}</p></li>)}</ul> : <p>Вариантов тем нет.</p>)}
  </div>
}

export function DeferredAiRequests({organization, queued, ...options}) {
  return <Queue {...options} key={organization} organization={organization} queued={queued?.organization === organization ? queued : null}/>
}
function Queue({organization, queued, applyDisabled, searchOnly, filterAction, onSelect, selectionBlocked}) {
  const filter = searchOnly ? 'search' : filterAction
  const panel = useRef(null)
  const [open, setOpen] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [error, setError] = useState('')
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState(false)
  const base = '/organizations/' + encodeURIComponent(organization) + '/deferred-ai'
  const [pages,setPages]=useState([])
  const before=pages.at(-1)
  useEffect(() => { if (queued) {setPages([]);panel.current.open=true} }, [queued])
  useEffect(() => {
    if (!open) return
    let current=true,timer
    const params=new URLSearchParams()
    if(filter)params.set('action',filter)
    if(before)params.set('before',before)
    const endpoint=base+(params.size?'?'+params:'')
    async function load(){
      try {
        const data=await api(endpoint)
        if(!current)return
        const visible=filter?data.filter(row=>row.action===filter):data
        setRows(visible);setListError('')
        if(visible.some(row=>['waiting','running'].includes(row.state)))timer=setTimeout(load,5000)
      } catch(failure){if(current)setListError(failure.message)}
      finally{if(current)setLoading(false)}
    }
    setLoading(true);setListError('')
    load()
    return ()=>{current=false;clearTimeout(timer)}
  }, [base, open, refresh, queued, filter, before])
  function changePage(next){
    setDetail(null);setRows([]);setError('');setPages(next)
  }
  async function act(row, cancel) {
    setBusy(true); setError('')
    try {
      if (cancel) await api(base + '/' + row.id + '/cancel', 'POST')
      else { const result = await api(base + '/' + row.id); setDetail({id:row.id, ...result}) }
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false); setRefresh(n => n + 1) }
  }
  return <details className="wide" ref={panel} onToggle={event => setOpen(event.currentTarget.open)}><summary>{filter === 'image-search' ? 'Мои отложенные поиски фотографий' : searchOnly ? 'Мои отложенные поиски' : 'Мои отложенные запросы ИИ'}</summary>
    {queued && <p role="status">Запрос добавлен в очередь. Результат можно будет открыть здесь.</p>}
    <button type="button" className="secondary" disabled={loading || busy} onClick={() => setRefresh(n => n + 1)}>Обновить очередь</button>
    {loading && <p role="status">Загрузка очереди…</p>}
    {listError && <p role="alert">{listError}</p>}{error && <p role="alert">{error}</p>}
    {!loading && !listError && rows.length === 0 && <p>{before?'Более ранних запросов нет.':'Отложенных запросов пока нет.'}</p>}
    <ul>{rows.map(row => <li key={row.id} className="my-3">
      <strong>{row.title}</strong>{queued?.id === row.id && ' · Новый запрос'}
      <p>{actions[row.action] || row.action} · {states[row.state] || row.state} · {date(row.created_at)}</p>
      {row.detail && <p>{row.detail}</p>}
      {['waiting','paused','running'].includes(row.state) && <>{row.state==='running' && <p>При отмене ответ текущего запроса будет отброшен.</p>}{row.state==='waiting' && row.next_at && <p>Следующая попытка — {date(row.next_at)}</p>}
        <button type="button" className="secondary" disabled={busy} onClick={() => act(row, true)}>Отменить запрос</button></>}
      {row.state === 'done' && (detail?.id === row.id ? <>
        <Result action={row.action} organization={organization} value={detail.result} onSelect={onSelect} selectionBlocked={selectionBlocked}/>
        {detail.result && row.id===queued?.id && queued.applyResult && (applyDisabled
          ? <small>Для применения ответа нужна та версия текста, с которой отправлен запрос.</small>
          : <button type="button" className="secondary" onClick={()=>queued.applyResult(detail.result)}>Применить к текущему материалу</button>)}
        <button type="button" className="secondary" onClick={() => setDetail(null)}>Скрыть ответ</button>
      </> : <button type="button" className="secondary" disabled={busy} onClick={() => act(row, false)}>Открыть ответ</button>)}
    </li>)}</ul>
    {pages.length>0 && <button type="button" className="secondary" disabled={busy || loading}
      onClick={()=>changePage(pages.slice(0,-1))}>К более новым запросам</button>}
    {rows.length===100 && <button type="button" className="secondary" disabled={busy || loading}
      onClick={()=>changePage([...pages,rows.at(-1).id])}>Более ранние запросы</button>}
  </details>
}
