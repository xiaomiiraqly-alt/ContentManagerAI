import {useState} from 'react'
import {api} from './Access'
import {DeferredAiRequests, SearchResults} from './DeferredAiRequests'

import {searchDomain} from './search-site.js'

export function SourceSearch({publicSearchSubject,organization, onSelect, selectionBlocked}) {
  const [query, setQuery] = useState('')
  const [site, setSite] = useState('')
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [response, setResponse] = useState(null)
  const [queued, setQueued] = useState(null)
  const [error, setError] = useState('')
  const domain = searchDomain(site.trim())
  const invalidDomain = Boolean(site.trim() && !domain)
  const phrase = query.trim()
  const fullQuery = domain ? phrase + ' site:' + domain : phrase
  const canSearch = Boolean(phrase) && !invalidDomain && fullQuery.length <= 500 && !loading
  function edit(setField, value) {
    setField(value); setConsent(false); setResponse(null); setError('')
  }
  function submitOnEnter(event) {
    if (event.key === 'Enter') { event.preventDefault(); search() }
  }
  async function search() {
    if (!consent || !canSearch) return
    setLoading(true); setConsent(false); setError(''); setResponse(null)
    try {
      const materialId=await publicSearchSubject?.()
      const result = await api('/organizations/' + encodeURIComponent(organization) + '/source-search',
        'POST', {query:phrase,...(materialId?{materialId}:{}), ...(domain ? {site:domain} : {}), allowExternal:true})
      if (result.deferred && result.id) setQueued({id:result.id, organization})
      else setResponse(result)
    } catch (failure) { setError(failure.message) }
    finally { setLoading(false) }
  }
  return <details><summary>Поиск общедоступных источников</summary>
    <label>Поисковая фраза<input maxLength={500} value={query} disabled={loading}
      onChange={event => edit(setQuery, event.target.value)} onKeyDown={submitOnEnter}/></label>
    <label>Домен источника<input value={site} placeholder="example.org" disabled={loading} autoCapitalize="none" spellCheck={false}
      aria-invalid={invalidDomain} onChange={event => edit(setSite, event.target.value)} onKeyDown={submitOnEnter}/>
      <small>При желании укажите сайт организации или научного журнала.</small></label>
    {invalidDomain && <p role="alert">Введите домен без протокола, пути и номера порта.</p>}
    {phrase && !invalidDomain && <p>Поисковому сервису будет передано <strong>{fullQuery}</strong>.</p>}
    {fullQuery.length > 500 && <p role="alert">Сократите запрос до 500 символов вместе с доменом. Сейчас {fullQuery.length}.</p>}
    <label className="channel-choice"><input type="checkbox" checked={consent} disabled={!canSearch}
      onChange={event => setConsent(event.target.checked)}/>Эта фраза общедоступна. Разрешаю передать её поисковому сервису для этого запроса.</label>
    <button type="button" className="secondary" disabled={!consent || !canSearch} onClick={search}>
      {loading ? 'Идёт поиск…' : 'Найти источники'}</button>
    {error && <p role="alert">{error}</p>}
    {response && <SearchResults organization={organization} value={response} onSelect={onSelect} selectionBlocked={selectionBlocked}/>}
    <DeferredAiRequests organization={organization} queued={queued} searchOnly onSelect={onSelect} selectionBlocked={selectionBlocked}/>
  </details>
}
