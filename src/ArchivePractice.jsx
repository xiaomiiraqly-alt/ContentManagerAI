import {useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'
export function ArchivePractice({org}){
  const [results,setResults]=useState(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const root='/organizations/'+encodeURIComponent(org.id)
  async function action(work){setBusy(true);setNotice('');try{await work()}catch(e){setNotice(e.message)}finally{setBusy(false)}}
  async function apply(s){
    const catalog=await api(root+'/editorial-catalog'),prev=catalog.settings.find(v=>v.kind===s.kind&&v.scope===s.scope)
    const value={...(prev?.value||{})},old=value[s.key]?.trim()
    const addition=s.value+(s.example.url?' ('+s.example.url+')':'')
    value[s.key]=old?.includes(addition)?old:[old,addition].filter(Boolean).join('\n')
    await api(root+'/editorial-catalog?'+new URLSearchParams({kind:s.kind,scope:s.scope}),'PUT',{revision:prev?.revision??0,value})
    setNotice('Предложение принято в новую версию настройки.')
  }
  return <section className="archive-tool"><h3>Сравнение площадок</h3><p>Темы, время публикаций и повторяющиеся приёмы по каждому каналу.</p>
    <button type="button" className="secondary" disabled={busy} onClick={()=>action(async()=>setResults(await api(root+'/archive-practice')))}>Сопоставить архивы площадок</button>
    {results?.length===0 && <p>Публикации пока не импортированы.</p>}
    {results?.map(p=><section key={p.platform}><h4>{platforms[p.platform]||p.platform} · {p.sample} публикаций</h4>
      {Object.entries({themes:'Темы рубрик',series:'Повторяющиеся теги серий',lexicon:'Повторяющаяся лексика',rhythm:'Время публикаций',visualStyles:'Визуальные признаки'}).map(([field,label])=><p key={field}>{label} · {p[field].map(x=>x.label+' ('+x.count+')').join(', ')||'Нет данных'}</p>)}
      {p.metrics.map(m=><p key={m.metric+m.rubric}>{m.rubric} · {m.metric}, медиана {m.median}, наблюдений {m.count}</p>)}
      {p.suggestions.map(s=><div key={s.key+s.scope}><p>{s.value}</p>{s.example.url && <a href={s.example.url} target="_blank" rel="noreferrer">Архивный пример</a>}{org.role==='admin' && <button type="button" className="secondary" disabled={busy} onClick={()=>action(()=>apply(s))}>Применить к {s.kind==='profile'?'профилю':s.kind==='channel'?'настройкам площадки':'правилам шаблона'}</button>}</div>)}</section>)}
    <p role="status">{notice}</p></section>
}
