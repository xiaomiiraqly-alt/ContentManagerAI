import LocalIllustrations from './LocalIllustrations'
import {useState} from 'react'
import {api} from './Access'
import {DeferredAiRequests, ImageResults} from './DeferredAiRequests'

function validUrl(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}

const fields = [
  ['title','Название фотографии',500], ['url','Страница источника',2048],
  ['imageUrl','Адрес изображения',2048], ['author','Автор фотографии',500], ['terms','Условия использования',4000],
]

export function ImageReferences({publicSearchSubject,organization, items, onChange, onAttach}) {
  const [query, setQuery] = useState('')
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [response, setResponse] = useState(null)
  const [queued, setQueued] = useState(null)
  const [edit, setEdit] = useState(null)
  const [imported,setImported]=useState({})
  async function acquire(item){
    setLoading(true);setError('')
    try{const prior=imported[item.id],asset=prior?await api('/assets/'+prior.id):await api('/organizations/'+encodeURIComponent(organization)+'/image-import','POST',item)
      setImported(rows=>({...rows,[item.id]:asset}));if(asset.state==='clean' && onAttach)onAttach({id:asset.id,name:asset.name,caption:item.author})
    }catch(e){setError(e.message)}finally{setLoading(false)}
  }
  const canSearch = query.trim() && consent && !loading
  const canVerify = edit && validUrl(edit.url.trim()) && edit.author.trim() && edit.terms.trim()
  const cannotSelect = Boolean(edit) || items.length >= 30
  async function search() {
    if (!canSearch) return
    setLoading(true); setError(''); setConsent(false); setResponse(null)
    try {
      const materialId=await publicSearchSubject?.()
      const result = await api('/organizations/' + encodeURIComponent(organization) + '/image-search',
        'POST', {query:query.trim(),...(materialId?{materialId}:{}),allowExternal:true})
      if (result.deferred && result.id) setQueued({id:result.id,organization})
      else setResponse(result)
    } catch (failure) { setError(failure.message) }
    finally { setLoading(false) }
  }
  function select(row) {
    if (cannotSelect) return
    const existing = items.find(item => item.url === row.url && item.imageUrl === row.imageUrl)
    setEdit(existing || {id:crypto.randomUUID(),title:row.title || '',url:row.url || '',imageUrl:row.imageUrl || '',
      terms:row.terms || '',author:row.author || '',verified:false})
    setError('')
  }
  function save() {
    if (!edit.title.trim() || !validUrl(edit.url.trim()) || !validUrl(edit.imageUrl.trim())) {
      setError('Укажите название, ссылку на источник и корректный адрес изображения.'); return
    }
    const value = {...edit}
    for (const [field] of fields) value[field] = edit[field].trim()
    value.verified = Boolean(edit.verified && canVerify)
    onChange(items.some(item => item.id === edit.id) ? items.map(item => item.id === edit.id ? value : item) : [...items,value])
    setEdit(null); setError('')
  }
  return <details className="wide"><summary>Фотографии и права · {items.length}</summary>
    <p>Ссылка на фотографию не подтверждает права на публикацию. Проверьте авторство и условия на странице источника. После проверки атрибуции можно импортировать оригинал.</p>
    <ul>{items.map(item => <li key={item.id}><strong>{item.title}</strong>
      <p>{item.verified ? 'Права проверены редактором' : 'Права требуют проверки'}{item.author && ' · '+item.author}</p>
      {item.verified && <button type="button" disabled={loading} onClick={()=>acquire(item)}>{imported[item.id]?'Проверить карантин и приложить':'Импортировать в медиатеку'}</button>}
      {imported[item.id] && <small>{imported[item.id].state==='quarantine'?'В карантине':imported[item.id].state==='clean'?'Оригинал проверен':'Файл отклонён'}</small>}
      {item.terms && <p>{item.terms}</p>}
      <button type="button" className="secondary" disabled={Boolean(edit)} onClick={() => {setEdit(item);setError('')}}>Редактировать атрибуцию</button>
      <button type="button" className="secondary" disabled={Boolean(edit)} onClick={() => onChange(items.filter(row => row.id !== item.id))}>Убрать ссылку</button>
    </li>)}</ul>
    <label>Фраза для поиска фотографий<input maxLength={500} value={query} disabled={loading}
      onChange={event => {setQuery(event.target.value); setConsent(false); setResponse(null);setError('')}}
      onKeyDown={event => {if (event.key === 'Enter') {event.preventDefault();search()}}}/></label>
    <label className="channel-choice"><input type="checkbox" checked={consent} disabled={!query.trim() || loading}
      onChange={event => setConsent(event.target.checked)}/>Эта поисковая фраза общедоступна. Разрешаю передать её для поиска фотографий.</label>
    <button className="secondary" type="button" disabled={!canSearch} onClick={search}>{loading ? 'Идёт поиск…' : 'Найти фотографии'}</button>
    {response && <ImageResults value={response} onSelect={select} selectionBlocked={cannotSelect}/>}
    <DeferredAiRequests organization={organization} queued={queued} filterAction="image-search" onSelect={select} selectionBlocked={cannotSelect}/>
    {edit && <fieldset><legend>Атрибуция фотографии</legend>
      {fields.map(([name,label,max]) => <label key={name}>{label}<input maxLength={max} value={edit[name]}
        onChange={event => setEdit({...edit,[name]:event.target.value,verified:false})}/></label>)}
      <label className="channel-choice"><input type="checkbox" checked={edit.verified} disabled={!canVerify}
        onChange={event => setEdit({...edit,verified:event.target.checked})}/>Я проверил автора и условия использования на странице источника</label>
      <button type="button" className="secondary" onClick={save}>Сохранить атрибуцию</button>
      <button type="button" className="secondary" onClick={() => {setEdit(null);setError('')}}>Закрыть без сохранения</button>
    </fieldset>}
    <LocalIllustrations organization={organization} onAttach={onAttach}/>
    {error && <p role="alert">{error}</p>}
  </details>
}
