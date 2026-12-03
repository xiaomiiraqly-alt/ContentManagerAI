import {useEffect,useState} from 'react'
import {api} from './Access'
import {channelLabel} from './calendar'
import {planningPeriod} from './planning-date'
import './planning-forms.css'

const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
const signed=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1,signDisplay:'exceptZero'})
const measures=['Цель','План','Подтверждено','Отклонение от цели']
function distribution(value,total){
  return number.format(value)+' · '+(total?number.format(100*value/total)+'%':'—')
}
function Measure({value,notes}){
  return <><span className="matrix-number">{value}</span>{notes && <small className="matrix-note">{notes}</small>}</>
}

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
  const rows=[...groups,...(other.plan || other.actual?[other]:[])].map(row=>{
    const delta=totals.actual && row.target!=null?100*row.actual/totals.actual-row.target:null
    const notes=[]
    if(delta!==null && Math.abs(delta)>row.tolerance)notes.push('Вне допуска')
    if(row.actual<row.min)notes.push('Ниже минимума')
    if(row.max!=null && row.actual>row.max)notes.push('Выше максимума')
    return {name:row.name,values:[row.target==null?'—':number.format(row.target)+'%',distribution(row.plan,totals.plan),
      distribution(row.actual,totals.actual),delta===null?'—':signed.format(delta)+' п. п.'],notes:notes.join(' · ')}
  })
  return <>
    {data && <>
      <p className="matrix-units">План и подтверждённые публикации: размещения и доля от итога (%).</p>
      <div className="matrix-wide"><table><caption className="sr-only">Распределение публикаций за период</caption>
        <thead><tr>{['Группа рубрик',...measures].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map((row,i)=><tr key={i}><th scope="row">{row.name}</th>{row.values.map((value,j)=>
          <td key={measures[j]}><Measure value={value} notes={j===3?row.notes:undefined}/></td>)}</tr>)}</tbody>
      </table></div>
      <div className="matrix-compact" aria-label="Распределение публикаций за период">{rows.map((row,i)=><section key={i}>
        <h3>{row.name}</h3><dl>{row.values.map((value,j)=><div key={measures[j]}>
          <dt>{measures[j]}</dt><dd><Measure value={value} notes={j===3?row.notes:undefined}/></dd>
        </div>)}</dl></section>)}</div>
      <details className="matrix-method"><summary>Как считается</summary>
        <p>План учитывает назначенную дату публикации. Факт учитывает дату подтверждения размещения по Москве. Публикация на двух площадках считается дважды. Доли рассчитываются отдельно для плана и факта. Прочерк означает, что показатель не рассчитан.</p>
      </details>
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
  return <details className="analysis-panel mb-3 matrix-planning" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Контент-матрица</summary>
    {open && <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <label className="planning-scope">Организация матрицы<select value={org} disabled={organization!=='all'} onChange={e=>setSelected(e.target.value)}>
          {workspace.organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <label className="planning-scope">Площадка матрицы<select value={scope} onChange={e=>setPreferred(e.target.value)}><option value="all">Все площадки</option>
          {scopes.map(c=><option key={c.id} value={c.platform}>{channelLabel(c)}</option>)}
        </select></label>
      </div>
      <h2 className="matrix-period">{planningPeriod(from,to)}</h2>
      <MatrixReport key={[org,scope,from,to].join('/')} org={org} scope={scope} from={from} to={to} admin={workspace.organizations.find(o=>o.id===org)?.role==='admin'}/>
    </div>}
  </details>
}
