import {useEffect,useState} from 'react'
import {api} from './Access'
export function ApprovalPaths({post}){
 const path='/organizations/'+encodeURIComponent(post.organization)+'/approval-paths'
 const [data,setData]=useState(null),[steps,setSteps]=useState([]),[name,setName]=useState(''),[edit,setEdit]=useState([]),[rev,setRev]=useState(0),[error,setError]=useState(''),[open,setOpen]=useState(false)
 async function load(){try{const [d,s]=await Promise.all([api(path),post.id&&post.revision?api(path+'/'+post.id):[]]);setData(d);setSteps(s);setError('')}catch(e){setError(e.message)}}
 useEffect(()=>{if(open)load()},[open,path,post.id,post.revision])
 async function send(url,method,value){try{await api(url,method,value);await load()}catch(e){setError(e.message)}}
 const admin=data?.people.find(p=>p.id===data.me)?.role==='admin'
 return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Назначенный маршрут согласования</summary>{data && <>
  {admin && <><label>Шаблон учреждения<select value={name} onChange={e=>{const t=data.paths.find(t=>t.name===e.target.value);setName(t?.name||'');setRev(t?.revision||0);setEdit(t?.steps||[])}}><option value="">Новый шаблон</option>{data.paths.map(t=><option key={t.name}>{t.name}</option>)}</select></label>
  <label>Название маршрута<input value={name} maxLength={100} onChange={e=>{setName(e.target.value);setRev(0)}}/></label>
  {edit.map((s,i)=><div key={i}><input aria-label={'Название шага '+(i+1)} value={s.title} onChange={e=>setEdit(edit.map((v,j)=>i===j?{...v,title:e.target.value}:v))}/>
   <select aria-label={'Исполнитель шага '+(i+1)} value={s.assigned} onChange={e=>setEdit(edit.map((v,j)=>i===j?{...v,assigned:e.target.value}:v))}>{data.people.map(p=><option key={p.id} value={p.id}>{p.login}</option>)}</select>
   <button type="button" onClick={()=>setEdit(edit.filter((_,j)=>i!==j))}>Убрать</button></div>)}
  <button type="button" onClick={()=>setEdit([...edit,{title:'',assigned:data.me}])}>Добавить согласующего</button>
  <button type="button" disabled={!name||!edit.length} onClick={()=>send(path,'PUT',{name,steps:edit,revision:rev})}>Сохранить шаблон</button>
  {post.revision && <button type="button" onClick={()=>send(path+'/'+post.id,'POST',{action:'install',name,revision:post.revision})}>{name?'Назначить выбранный маршрут':'Снять маршрут'}</button>}</>}
  {steps.map((s,i)=><p key={i}>{i+1}. {s.title} · {s.login} · {s.approved_at?'Согласовано':<button type="button" disabled={s.assigned!==data.me||steps.slice(0,i).some(p=>!p.approved_at)}
    onClick={()=>send(path+'/'+post.id,'POST',{action:'approve',ordinal:i,revision:post.revision})}>Согласовать шаг</button>}</p>)}</>}
  {error && <p role="alert">{error}</p>}</details>
}
