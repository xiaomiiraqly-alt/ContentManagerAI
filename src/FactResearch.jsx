import {useState} from 'react'
import {api} from './Access'
import {compareSources} from './source-comparison'
export function FactResearch({organization,materialId,publicMaterial,facts,onUse}){
  const [results,setResults]=useState([]),[working,setWorking]=useState(false),[error,setError]=useState(''),[domain,setDomain]=useState('')
  const base='/organizations/'+encodeURIComponent(organization)
  async function check(external){
    setWorking(true);setError('');setResults([])
    try{
      const data=await api(base+'/fact-research','POST',{facts:facts.filter(f=>f.claim.trim()).map(({id,claim})=>({id,claim}))})
      for(const row of data){
        if(external){
          const found=await api(base+'/source-search','POST',{materialId,query:row.claim.slice(0,480),site:domain.trim(),allowExternal:true})
          if(found.deferred)row.notice='Поиск отложен; ответ появится в очереди.'
          else for(const hit of (found.results||[]).slice(0,3)){
            if(!hit.url.startsWith('https://'))continue
            try{
              const snap=await api(base+'/source-pages','POST',{url:hit.url,allowExternal:true})
              const words=row.claim.toLowerCase().match(/[а-яёa-z]{4,}/giu)||[]
              const passages=snap.text.split(/\n+|(?<=[.!?])\s+/u).filter(s=>s.trim()).map(text=>({text,score:words.filter(w=>text.toLowerCase().includes(w)).length}))
              const excerpt=passages.sort((a,b)=>b.score-a.score)[0]?.text.slice(0,1000)
              if(excerpt)row.evidence.push({id:crypto.randomUUID(),date:hit.date||snap.fetchedAt.slice(0,10),url:hit.url,excerpt,snapshotId:snap.id})
            }catch(e){row.notice='Часть первоисточников недоступна: '+e.message}
          }
          row.checks=compareSources([{excerpt:row.claim},...row.evidence])
        }
        setResults(old=>[...old,row])
      }
    }catch(e){setError(e.message)}finally{setWorking(false)}
  }
  return <details><summary>Независимая сверка утверждений и зависимые редакции</summary>
    <button type="button" className="secondary" disabled={working||!facts.some(f=>f.claim.trim())} onClick={()=>check(false)}>Сверить утверждения с документами, реестрами и снимками</button>
    {publicMaterial&&materialId && <><label>Домен научного или правового первоисточника<input maxLength={200} value={domain} onChange={e=>setDomain(e.target.value)}/></label>
      <button type="button" className="secondary" disabled={working||!domain.trim()||!facts.length} onClick={()=>check(true)}>Разрешить поиск утверждений и чтение первоисточников этого домена</button></>}
    {error && <p role="alert">{error}</p>}
    {results.filter(r=>facts.some(f=>f.id===r.id&&f.claim===r.claim)).map(r=><article key={r.id}><strong>{r.claim}</strong><p>{r.notice||(!r.evidence.length?'Подходящих действующих первоисточников нет.':'Сверьте утверждение с приведёнными выдержками.')}</p>
      {r.checks.map((c,i)=><div key={i}>{c.reason}<blockquote>{c.left}</blockquote><blockquote>{c.right}</blockquote></div>)}
      {r.evidence.map(s=><div key={s.id}><a href={s.url} target="_blank" rel="noreferrer">Первоисточник · {s.date}</a><blockquote>{s.excerpt}</blockquote>
        <button type="button" className="secondary" onClick={()=>onUse(r,s)}>Связать утверждение с этой выдержкой</button></div>)}
      {r.dependencies.map(d=><p key={[d.id,d.revision,d.approved].join('/')}>{d.title} · ред. {d.revision} · {d.approved?'согласованная':'текущая'}</p>)}</article>)}</details>
}
