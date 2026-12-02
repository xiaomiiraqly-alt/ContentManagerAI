import {useEffect,useState} from 'react'
import {api} from './Access'
import {platforms} from './calendar'

function MatrixReport({org,scope,from,to,admin}) {
  const [data,setData]=useState(null)
  const [draft,setDraft]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const path='/organizations/'+encodeURIComponent(org)+'/matrix'
  useEffect(()=>{
    let active=true
    api(path+'?'+new URLSearchParams({scope,from,to})).then(value=>{if(active)setData(value)})
      .catch(error=>{if(active)setMessage(error.message)})
    return ()=>{active=false}
  },[path,scope,from,to])
  const totals={plan:0,actual:0}
  const groups=(data?.groups || []).map(group=>({...group,plan:0,actual:0}))
  const other={name:'Без распределения',plan:0,actual:0}
  for(const row of data?.counts || []) {
    const group=groups.find(g=>g.tags.includes(row.tag)) || other
    group[row.metric]+=row.count
    totals[row.metric]+=row.count
  }
  function change(index,field,value) {
    setDraft(rows=>rows.map((row,i)=>i===index?{...row,[field]:value}:row))
  }
  async function save(event) {
    event.preventDefault()
    const rows=draft.map(row=>({...row,tags:row.tags.split(',').map(tag=>tag.trim()).filter(Boolean)}))
    setBusy(true)
    try {
      const result=await api(path,'PUT',{groups:rows,scope,revision:data.revision})
      setData({...data,revision:result.revision,groups:rows})
      setDraft(null)
      setMessage('Цели сохранены')
    } catch(error){setMessage(error.message)}
    finally{setBusy(false)}
  }
  const distribution=(value,total)=>total?value+' · '+(100*value/total).toLocaleString('ru',{maximumFractionDigits:1})+'%':'0 · —'
  return <>
    {data && <>
      <p>План и факт показаны в размещениях и процентах от итога. Для плана берётся дата публикации, для факта — дата подтверждения по Москве. Каждый канал считается отдельно.</p>
      <div className="overflow-x-auto"><table><caption>Распределение публикаций за период</caption>
        <thead><tr>{['Группа рубрик','Цель','План','Подтверждено','Отклонение от цели'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{[...groups,...(other.plan || other.actual?[other]:[])].map((row,i)=>{
          const delta=totals.actual?100*row.actual/totals.actual-row.target:null
          return <tr key={i}><th scope="row">{row.name}</th><td>{row.target==null?'—':row.target+'%'}</td>
            <td>{distribution(row.plan,totals.plan)}</td><td>{distribution(row.actual,totals.actual)}</td>
            <td>{row.target==null || delta===null?'—':delta.toLocaleString('ru',{maximumFractionDigits:1,signDisplay:'exceptZero'})+' п. п.'}
              {delta!==null && Math.abs(delta)>row.tolerance && ' · вне допуска'}
              {row.actual<row.min && ' · ниже минимума'}{row.max!=null && row.actual>row.max && ' · выше максимума'}
            </td></tr>
        })}</tbody></table></div>
      {admin && !draft && <button type="button" className="secondary" onClick={()=>{setMessage('');setDraft(data.groups.map(g=>({...g,tags:g.tags.join(', ')})))}}>Изменить цели</button>}
      {draft && <form onSubmit={save}><fieldset disabled={busy}>
        {draft.map((g,i)=><fieldset key={i} className="fields"><legend>{g.name}</legend>
          <label>Название группы<input required value={g.name} onChange={e=>change(i,'name',e.target.value)}/></label>
          <label>Рубрики через запятую<textarea value={g.tags} onChange={e=>change(i,'tags',e.target.value)}/></label>
          {[['target','Цель, %'],['min','Минимум публикаций'],['max','Максимум публикаций'],['tolerance','Допуск, п. п.']].map(([field,label])=><label key={field}>{label}
            <input type="number" min="0" max={['target','tolerance'].includes(field)?100:undefined} required={field!=='max'} value={g[field]??''}
              onChange={e=>change(i,field,e.target.value===''?null:Number(e.target.value))}/></label>)}
          <button type="button" onClick={()=>setDraft(rows=>rows.filter((_,index)=>index!==i))}>Убрать группу</button>
        </fieldset>)}
        <button type="button" className="secondary" onClick={()=>setDraft([...draft,{name:'Новая группа',tags:'',target:0,min:0,max:null,tolerance:0}])}>Добавить группу</button>
        <button className="primary">Сохранить цели</button> <button type="button" onClick={()=>setDraft(null)}>Отмена</button>
      </fieldset></form>}
    </>}
    {message && <small role="status">{message}</small>}
  </>
}

export default function ContentMatrix({workspace,organization,platform,from,to}) {
  const [open,setOpen]=useState(false)
  const [selected,setSelected]=useState(organization==='all'?workspace.organizations[0]?.id:organization)
  const org=organization==='all'?selected:organization
  const scopes=workspace.channels.filter(channel=>channel.org_id===org)
  const [preferred,setPreferred]=useState(platform)
  const scope=scopes.some(c=>c.platform===preferred)?preferred:'all'
  return <details className="analysis-panel mb-3" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Контент-матрица</summary>
    {open && <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <label className="planning-scope">Организация матрицы<select value={org} disabled={organization!=='all'} onChange={e=>setSelected(e.target.value)}>
          {workspace.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <label className="planning-scope">Площадка матрицы<select value={scope} onChange={e=>setPreferred(e.target.value)}><option value="all">Все площадки</option>
          {scopes.map(c=><option key={c.id} value={c.platform}>{platforms[c.platform]}</option>)}
        </select></label>
      </div>
      <strong>{from} — {to}</strong>
      <MatrixReport key={[org,scope,from,to].join('/')} org={org} scope={scope} from={from} to={to} admin={workspace.organizations.find(o=>o.id===org)?.role==='admin'}/>
    </div>}
  </details>
}
