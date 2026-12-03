import {useId,useRef,useState} from 'react'
import {api} from './Access'
import {CorrectionRule,memoryKinds} from './EditorPrompts'

export function AiRules({org}){
  const path='/organizations/'+org.id+'/ai-rules'
  const [base,setBase]=useState(null),[text,setText]=useState('')
  const [pending,setPending]=useState(null),[busy,setBusy]=useState(false)
  const [message,setMessage]=useState(''),[error,setError]=useState('')
  const [history,setHistory]=useState(null),[more,setMore]=useState(false),[selected,setSelected]=useState(null)
  const dialog=useRef(null),titleId=useId(),editCount=useRef(0)
  const currentText=useRef(''),confirmed=useRef(null)
  function setDraft(value){currentText.current=value;editCount.current++;setText(value)}
  function updateBase(row){confirmed.current=row;setBase(row)}
  function clearHistory(){setHistory(null);setSelected(null);setMore(false)}
  async function loadHistory(append=false){
    setBusy(true);setError('')
    try{
      const cursor=append?'?before='+history[history.length-1].revision:''
      const rows=await api(path+'/history'+cursor)
      setHistory(append?[...history,...rows]:rows);setMore(rows.length===20)
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function currentVersion(save=false){
    const started=editCount.current
    setBusy(true);setError('');setMessage('')
    try{
      const row=save?await api(path,'PUT',{revision:base.revision,text}):await api(path)
      if(row.revision<(confirmed.current?.revision??0))return
      if(started!==editCount.current){
        if(save)updateBase(row)
        setMessage(save?'Отправленная версия утверждена. Позднейшие правки остались в поле.':'Пока загружалась версия, текст изменился. Ваши правки сохранены в поле.')
        return
      }
      updateBase(row);setDraft(row.rule_text);clearHistory()
      setMessage(save?'Правила утверждены':'Текущая версия загружена.')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function replaceWith(version){
    if(version==='current'){void currentVersion();return}
    setDraft(version.rule_text);setError('')
    setMessage('Текст версии '+version.revision+' перенесён в редактор. Для применения утвердите правила.')
  }
  function requestReplacement(version){
    if(base && currentText.current!==base.rule_text){
      setPending(version);dialog.current.showModal()
    }else replaceWith(version)
  }
  function onCorrection(row){
    const modified=currentText.current!==confirmed.current?.rule_text
    updateBase(row);clearHistory();setError('')
    if(!modified)setDraft(row.rule_text)
    setMessage(modified?'Редакционная правка утверждена. Ваш текст остался в поле.':'Редакционная правка утверждена')
  }
  return <details onToggle={event=>{if(event.target===event.currentTarget && event.currentTarget.open && !base && !busy)void currentVersion()}}>
    <summary>Редакционные правила ИИ</summary>
    <label className="block">Правила организации<textarea className="block w-full" rows={4} maxLength={4000}
      disabled={!base} value={text} onChange={event=>{setDraft(event.target.value);setMessage('')}}/></label>
    <button className="secondary" disabled={busy||!base} onClick={()=>currentVersion(true)}>Утвердить правила</button>
    <button className="secondary" disabled={busy} onClick={()=>requestReplacement('current')}>Загрузить текущую версию</button>
    <button className="secondary" disabled={busy} onClick={()=>loadHistory()}>История правил</button>
    <CorrectionRule path={path} revision={base?.revision} disabled={busy||!base} onSaved={onCorrection}/>
    {history && <div>
      {history.length===0?<p>Утверждённых версий пока нет.</p>:<label>Утверждённая версия
        <select value={selected?.revision??''} disabled={busy} onChange={event=>setSelected(history.find(row=>row.revision===Number(event.target.value))??null)}>
          <option value="">Выберите версию</option>
          {history.map(row=><option key={row.revision} value={row.revision}>v{row.revision} · {row.login} · {new Date(row.approved_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</option>)}
        </select></label>}
      {more && <button className="secondary" disabled={busy} onClick={()=>loadHistory(true)}>Более ранние версии</button>}
      {selected && <div>{selected.correction && <><strong>{memoryKinds[selected.correction.category]||'Утверждённая правка'}</strong>{selected.correction.reason && <p>Основание · {selected.correction.reason}</p>}
        <p>Было · {selected.correction.before}</p><p>Стало · {selected.correction.after}</p><p>Правило · {selected.correction.rule}</p></>}
        <p className="whitespace-pre-wrap">{selected.rule_text||'Правила пусты'}</p>
        <button className="secondary" disabled={busy} onClick={()=>requestReplacement(selected)}>Использовать эту редакцию</button></div>}
    </div>}
    {base?.revision>0 && <p>Версия {base.revision}</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    <dialog ref={dialog} aria-labelledby={titleId} className="replace-channel-dialog" onClose={()=>setPending(null)}>
      <h2 id={titleId}>Заменить введённые правила?</h2>
      <p>В поле есть неутверждённые правки. При замене в нём появится {pending==='current'?'текущая версия с сервера':'текст выбранной версии'}.</p>
      <div className="setting-dialog-actions">
        <button type="button" className="primary" autoFocus onClick={()=>dialog.current.close()}>Продолжить редактирование</button>
        <button type="button" className="secondary" onClick={()=>{dialog.current.close();replaceWith(pending)}}>Заменить текст</button>
      </div>
    </dialog>
  </details>
}
