import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {todayKey} from './calendar'

function Task({row,data,org,path,onSaved,onClose}){
  const [values,setValues]=useState({...row}),[text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const commentId=useRef(crypto.randomUUID())
  const field=(k,v)=>setValues(p=>({...p,[k]:v}))
  async function submit(comment=false){
    setBusy(true);setError('')
    try{
      if(comment){await api(path+'/'+row.id+'/comments','POST',{id:commentId.current,body:text});commentId.current=crypto.randomUUID()}
      else{const {id,revision,title,material,assignee,due,state}=values
        await api(path+'/'+id,'PUT',{id,revision,title,org,material,assignee,due,state})}
      onSaved()
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <form className="fields" onSubmit={e=>{e.preventDefault();submit()}}><fieldset disabled={busy} className="wide grid gap-2">
    <label>Задание<input required maxLength={400} value={values.title} onChange={e=>field('title',e.target.value)}/></label>
    <label>Исполнитель задачи<select value={values.assignee} onChange={e=>field('assignee',e.target.value)}>{data.people.map(p=><option key={p.id} value={p.id}>{p.login}</option>)}</select></label>
    <label>Срок задания<input type="date" required value={values.due} onChange={e=>field('due',e.target.value)}/></label>
    <label>Материал задачи<select value={values.material || ''} disabled={Boolean(row.revision)} onChange={e=>field('material',e.target.value || null)}>
      <option value="">Без материала</option>{data.posts.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
    <label>Состояние задания<select value={values.state} onChange={e=>field('state',e.target.value)}>
      <option value="open">Назначено</option><option value="working">В работе</option><option value="done">Выполнено</option></select></label>
    {(row.comments ?? []).map(c=><p key={c.id}><strong>{c.login}</strong> · {c.body}</p>)}
    {row.revision>0 && <><label>Ответ на задание<textarea value={text} maxLength={4000} onChange={e=>{commentId.current=crypto.randomUUID();setText(e.target.value)}}/></label>
      <button type="button" className="secondary" disabled={!text.trim()} onClick={()=>submit(true)}>Добавить ответ</button></>}
    <div><button className="primary">Сохранить задание</button> <button type="button" onClick={onClose}>Закрыть</button></div>
    {error && <p role="alert">{error}</p>}
  </fieldset></form>
}
export function ProductionTasks({organization,onMaterial}){
  const [org,setOrg]=useState(''),[workspace,setWorkspace]=useState(null),[data,setData]=useState(null),[draft,setDraft]=useState(null)
  const [revision,setRevision]=useState(0),[error,setError]=useState('')
  useEffect(()=>{let active=true;api('/workspace').then(w=>{if(active){setWorkspace(w);setOrg(organization==='all'?w.organizations[0]?.id:organization)}})
    .catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[organization])
  const path='/organizations/'+encodeURIComponent(org)+'/production-tasks'
  useEffect(()=>{if(!org)return;let active=true;setDraft(null);setData(null)
    Promise.all([api(path),api('/posts')]).then(([d,posts])=>{if(active)setData({...d,posts:posts.filter(p=>p.organization===org)})})
      .catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[org,revision,path])
  return <section><h2>Редакционные задания</h2>
    {workspace && organization==='all' && <label className="planning-scope">Организация заданий<select value={org} onChange={e=>setOrg(e.target.value)}>{workspace.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
    {error && <p role="alert">{error}</p>}{data && (draft?<Task key={draft.id} row={draft} data={data} org={org} path={path} onClose={()=>setDraft(null)} onSaved={()=>setRevision(n=>n+1)}/>:
    <><button type="button" className="secondary" disabled={!data.people.length} onClick={()=>setDraft({id:crypto.randomUUID(),title:'',revision:0,material:null,
      assignee:data.people.some(p=>p.id===workspace?.user.id)?workspace.user.id:data.people[0]?.id,due:todayKey(),state:'open'})}>Создать редакционное задание</button>
    <ul>{data.rows.map(r=><li key={r.id}><button type="button" onClick={()=>setDraft(r)}>{r.title} · {r.due}{r.state==='done'?' · выполнено':r.due<todayKey()?' · просрочено':''}</button>
      {r.material && <OpenMaterialButton id={r.material} onOpen={onMaterial}>Открыть материал</OpenMaterialButton>}</li>)}</ul></>)}
  </section>
}
