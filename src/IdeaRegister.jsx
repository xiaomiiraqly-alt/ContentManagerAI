import {OpenMaterialButton} from './OpenMaterialButton'
import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

const stages={new:'Новая',research:'В разработке',ready:'Готова к подготовке материала',archived:'В архиве'}
const labels={title:'Название идеи',description:'Описание идеи',format:'Формат',season:'Сезонность',priority:'Приоритет',origin:'Источник идеи'}
function blank(channels){return {id:crypto.randomUUID(),revision:0,title:'',description:'',format:'',season:'',priority:'',origin:'',rubric:'',platforms:channels.slice(0,1).map(c=>c.platform),stage:'new'}}

function OrganizationIdeas({org,channels,rubrics,onOpen}){
 const [rows,setRows]=useState([]),[page,setPage]=useState(0),[more,setMore]=useState(false),[reload,setReload]=useState(0)
 const [draft,setDraft]=useState(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState('')
 const base='/organizations/'+org.id+'/ideas'
 useEffect(()=>{let active=true;api(base+'?page='+page).then(r=>{if(active){setRows(r.items);setMore(r.more)}}).catch(e=>{if(active)setNotice(e.message)})
   return ()=>{active=false}},[base,page,reload])
 const [derivatives,setDerivatives]=useState({})
 const refresh=()=>setReload(n=>n+1)
 async function save(){
   setBusy(true)
   try{const fields=Object.fromEntries(['id','revision','rubric','platforms','stage',...Object.keys(labels)].map(k=>[k,draft[k]]))
     await api(base,'PUT',fields);setDraft(null);setPage(0);refresh();setNotice('Идея сохранена.')
   }catch(e){setNotice(e.message)}finally{setBusy(false)}
 }
 async function derive(row){
   const id=derivatives[row.id]||crypto.randomUUID();setDerivatives(last=>({...last,[row.id]:id}));setBusy(true)
   try{const material=await api(base+'/'+row.id+'/material','POST',{id,revision:row.revision});refresh()
     await onOpen(material.id);setDerivatives(last=>({...last,[row.id]:null}))
   }catch(e){setNotice(e.message)}finally{setBusy(false)}
 }
 const edit=['admin','editor','approver'].includes(org.role)
 return <section><label className="planning-scope">Стадия на этой странице<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Все</option>{Object.entries(stages).map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>
 {rows.filter(r=>!filter||r.stage===filter).map(row=><details key={row.id}><summary>{row.title} · {stages[row.stage]}</summary>
 <p>{row.description}</p><p>{[row.rubric,row.priority,row.season,row.origin].filter(Boolean).join(' · ')}</p>
 {row.materials.map(id=><OpenMaterialButton className="secondary" key={id} id={id} onOpen={onOpen}>Открыть материал {id.slice(0,8)}</OpenMaterialButton>)}
 {edit && <><button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(row)}>Изменить идею</button>
 <button type="button" className="secondary" disabled={busy||row.stage==='archived'} onClick={()=>derive(row)}>Подготовить материал</button></>}</details>)}
 <div>{page>0&&<button type="button" onClick={()=>setPage(page-1)}>Предыдущие идеи</button>}{more&&<button type="button" onClick={()=>setPage(page+1)}>Следующие идеи</button>}</div>
 {edit&&!draft&&<button type="button" className="secondary" onClick={()=>setDraft(blank(channels))}>Зарегистрировать тему</button>}
 {draft&&<fieldset className="fields" disabled={busy}>{Object.entries(labels).map(([k,label])=><label key={k}>{label}<textarea value={draft[k]} maxLength={k==='title'?180:k==='description'?30000:2000} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}
 <label>Предлагаемая рубрика<select value={draft.rubric} onChange={e=>setDraft({...draft,rubric:e.target.value})}><option value="">Не выбрана</option>{[...new Set([draft.rubric,...rubrics.map(r=>r.name)])].filter(Boolean).map(r=><option key={r}>{r}</option>)}</select></label>
 {channels.map(c=><label key={c.id}><input type="checkbox" checked={draft.platforms.includes(c.platform)} onChange={e=>setDraft({...draft,platforms:e.target.checked?[...draft.platforms,c.platform]:draft.platforms.filter(p=>p!==c.platform)})}/>{c.display_name||platforms[c.platform]}</label>)}
 <label>Статус разработки<select value={draft.stage} onChange={e=>setDraft({...draft,stage:e.target.value})}>{Object.entries(stages).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 <button type="button" className="primary" disabled={!draft.title.trim()||!draft.platforms.length} onClick={save}>Сохранить идею</button><button type="button" onClick={()=>setDraft(null)}>Отмена</button></fieldset>}
 <p role="status">{notice}</p></section>
}
export function IdeaRegister({workspace,organization,onOpen}){
 const [expanded,setExpanded]=useState(false),[chosen,setChosen]=useState('')
 const org=workspace.organizations.find(o=>o.id===(organization==='all'?chosen:organization))||workspace.organizations[0]
 if(!org)return null
 return <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>Темы в разработке</summary>
 {expanded&&<>{organization==='all'&&<label className="planning-scope">Организация идеи<select value={org.id} onChange={e=>setChosen(e.target.value)}>{workspace.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
 <OrganizationIdeas key={org.id} org={org} channels={workspace.channels.filter(c=>c.org_id===org.id)} rubrics={workspace.rubrics.filter(r=>r.org_id===org.id&&r.state==='active')} onOpen={onOpen}/></>}</details>
}
