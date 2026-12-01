import {useState} from 'react'
import {api} from './Access'

export function EditorialRepeats({draft,onExceptions}){
  const [days,setDays]=useState(90),[semantic,setSemantic]=useState(true),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [reason,setReason]=useState('Сезонное обновление')
  async function check(offset=0){
    setBusy(true);setError('')
    try{
      const data=await api('/organizations/'+encodeURIComponent(draft.organization)+'/editorial-repeats','POST',{
        id:draft.id||undefined,title:draft.title,body:draft.body||'',tag:draft.tag||'',days,semantic,offset,
        facts:(draft.facts??[]).map(row=>row.claim),files:[...new Set([draft.imageAssetId,...(draft.intakeAssetIds??[]),...Object.values(draft.channelFiles??{}).flatMap(rows=>rows.flatMap(row=>[row.id,row.variantOf]))].filter(Boolean))]
      })
      setResult(prev=>({...data,matches:offset?[...(prev?.matches??[]),...data.matches]:data.matches}))
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const exceptions=draft.repeatExceptions??{}
  return <details className="wide"><summary>Проверить повторы публикаций</summary>
    <p>Проверяются доступные организации. Между учреждениями смысл сопоставляется общей серверной моделью. Изображения сверяются по оригиналу и визуальному отпечатку.</p>
    <label>Период<select value={days} onChange={e=>{setDays(Number(e.target.value));setResult(null)}}>{[30,90,180,365].map(n=><option key={n} value={n}>{n} дней</option>)}</select></label>
    <label><input type="checkbox" checked={semantic} onChange={e=>{setSemantic(e.target.checked);setResult(null)}}/>Дополнить локальным смысловым поиском</label>
    <button className="secondary" type="button" disabled={busy||!draft.title.trim()} onClick={()=>check()}>Проверить историю</button>
    {error && <p role="alert">{error}</p>}
    {result && <><p>Материалов за период: {result.total}. В выбранной рубрике организации: {result.rubricCount}.</p>
      {result.notice && <p role="status">{result.notice}</p>}
      <label>Основание допустимого повтора<select value={reason} onChange={e=>setReason(e.target.value)}>{['Сезонное обновление','Продолжение серии','Согласованная републикация','Размещение одной темы на разных площадках'].map(value=><option key={value}>{value}</option>)}</select></label>
      {result.matches.map(row=><article key={row.id}><strong>{row.title}</strong><p>{row.organization} · {new Date(row.date).toLocaleDateString('ru-RU')} · {row.reasons.join(', ')}</p><p>{row.excerpt}</p>
        <p>{row.angle}</p>{exceptions[row.id] && <p>Редактор подтвердил: {exceptions[row.id]}</p>}
        <button type="button" className="secondary" onClick={()=>{const next={...exceptions};if(next[row.id])delete next[row.id];else next[row.id]=reason;onExceptions(next)}}>{exceptions[row.id]?'Снять исключение':'Разрешить этот повтор'}</button>
      </article>)}
      {!result.matches.length && <p>Совпадений в просмотренной части истории нет.</p>}
      {result.next!==null && <button className="secondary" type="button" disabled={busy} onClick={()=>check(result.next)}>Проверить следующую часть истории</button>}</>}
  </details>
}
