import {useRef, useState} from 'react'
import {api} from './Access'

export function SourcePage({organization, url, snapshotId, excerpt, date, onSelect, selectionBlocked}) {
  const [page, setPage] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState('')
  const body = useRef(null)
  const [latest, setLatest] = useState(null)
  const base = '/organizations/' + encodeURIComponent(organization) + '/source-pages'
  function rememberSelection(){
    const field=body.current
    if(field&&document.activeElement===field)setSelection(field.value.slice(field.selectionStart,field.selectionEnd).trim())
  }
  async function checkCurrentPage() {
    setLoading(true); setError(''); setLatest(null)
    try { setLatest(await api(base, 'POST', {url:page.url, allowExternal:true})) }
    catch (failure) { setError(failure.message) }
    finally { setLoading(false) }
  }
  async function read() {
    setLoading(true); setError(''); setSelection(''); setLatest(null)
    try {
      const result = snapshotId ? await api(base + '/' + encodeURIComponent(snapshotId)) :
        await api(base, 'POST', {url, allowExternal:true})
      setPage(result)
    } catch (failure) { setError(failure.message) }
    finally { setLoading(false) }
  }
  return <div>
    {!snapshotId && <small>При чтении сервер организации обратится к публичной странице по этой ссылке и сохранит её текст.</small>}
    <button className="secondary" type="button" disabled={loading} onClick={read}>
      {loading ? 'Загрузка страницы…' : snapshotId ? 'Открыть сохранённую страницу' : 'Прочитать первоисточник'}</button>
    {error && <p role="alert">{error}</p>}
    {page && <section aria-label="Текст первоисточника"><strong>{page.title}</strong>
      <p>Прочитано {new Date(page.fetchedAt).toLocaleString('ru-RU')}.
        {' '}{!page.previousHash ? 'Первое чтение.' : page.changed ? 'Текст изменился с прошлого чтения.' : 'Текст совпадает с предыдущим чтением.'}</p>
      <a href={'/api'+base+'/'+encodeURIComponent(page.id)+'/original'} download>Скачать исходный файл</a>
      <label>Текст страницы<textarea readOnly rows={8} ref={body} value={page.text}
        onSelect={rememberSelection} onPointerUp={rememberSelection} onKeyUp={rememberSelection}/></label>
      {snapshotId && <div>
        <small>При проверке сервер повторно прочитает страницу по сохранённой ссылке.</small>
        <button type="button" className="secondary" disabled={loading} onClick={checkCurrentPage}>Проверить актуальность цитаты</button>
        {latest && <section aria-label="Результат проверки цитаты" role="status">
          <p>Проверено {new Date(latest.fetchedAt).toLocaleString('ru-RU')}.</p>
          <p>{latest.hash === page.hash ? 'Текст совпадает с прикреплённым снимком.' : 'Текст изменился относительно прикреплённого снимка.'}</p>
          {excerpt && <p>{latest.text.includes(excerpt) ? 'Точная цитата найдена в новой версии.' : 'Точная цитата отсутствует в новой версии.'}</p>}
        </section>}
      </div>}
      {onSelect && <><p>Выделите выдержку длиной до 4000 символов.</p>
        <button type="button" className="secondary" disabled={selectionBlocked || !selection.length || selection.length > 4000}
          onClick={() => onSelect({url:page.url,date,excerpt:selection,snapshotId:page.id})}>Перенести выделенную выдержку</button></>}
      <button type="button" className="secondary" disabled={loading} onClick={()=>{setSelection('');setPage(null)}}>Скрыть текст страницы</button>
    </section>}
  </div>
}
