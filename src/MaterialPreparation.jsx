import {ApprovalPaths} from './ApprovalPaths'
import {stages,visibleStage} from './preparation-stages'
export function MaterialPreparation({draft,update}){
  const steps=draft.releaseChecklist??[],derived=['Готово к публикации','Опубликовано']
  function change(index,values){update('releaseChecklist',steps.map((s,i)=>i===index?{...s,...values}:s))}
  return <details className="wide"><summary>Этап подготовки и маршрут проверки · {visibleStage(draft)}</summary>
    <ApprovalPaths post={draft}/>
    <label>Этап подготовки<select value={visibleStage(draft)} disabled={derived.includes(visibleStage(draft))} onChange={e=>update('preparationStage',e.target.value)}>
      {stages.filter(s=>!derived.includes(s)||visibleStage(draft)===s).map(s=><option key={s}>{s}</option>)}</select></label>
    {steps.map((step,i)=><div key={step.id} className="flex flex-wrap gap-2"><label>Шаг {i+1}<input required maxLength={140} value={step.title}
      onChange={e=>change(i,{title:e.target.value,done:false})}/></label>
      <label><input type="checkbox" checked={step.done} disabled={!step.title.trim() || steps.slice(0,i).some(s=>!s.done)}
        onChange={e=>update('releaseChecklist',steps.map((s,j)=>j===i?{...s,done:e.target.checked}:!e.target.checked && j>i?{...s,done:false}:s))}/> Выполнен</label>
      <button type="button" onClick={()=>update('releaseChecklist',steps.filter((_,j)=>j!==i))}>Убрать шаг</button></div>)}
    <button type="button" disabled={steps.length>=20} onClick={()=>update('releaseChecklist',[...steps,{id:crypto.randomUUID(),title:'',done:false}])}>Добавить шаг до согласования</button>
  </details>
}
