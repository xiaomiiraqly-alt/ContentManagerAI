import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

export function suggestedScenario(post,definitions){
  const media=Boolean(post.imageAssetId||post.intakeAssetIds?.length||Object.keys(post.channelFiles||{}).length)
  const normative=/правов|закон|постановлен|приказ/iu.test(post.title+' '+post.tag)
  const preferred=media?['render','quality','attach']:normative?['search','fact','approval']:['model','template','approval']
  return [...definitions].filter(d=>d.blueprint.trigger!=='calendar'&&!d.blueprint.steps.some(s=>s.kind==='delivery')).map(d=>({
    ...d,score:d.blueprint.steps.reduce((sum,s)=>sum+(preferred.includes(s.kind)?preferred.length-preferred.indexOf(s.kind):0),0)
  })).sort((a,b)=>b.score-a.score||a.blueprint.name.localeCompare(b.blueprint.name))[0]
}
export function IntakeScenario({draft,save,revision,id}){
  const [defs,setDefs]=useState([]),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false)
  const attempt=useRef(null),base='/organizations/'+encodeURIComponent(draft.organization)
  useEffect(()=>{if(!open)return;let active=true
    api(base+'/processes').then(v=>{if(active)setDefs(v.definitions)}).catch(e=>{if(active)setStatus(e.message)})
    return ()=>{active=false}
  },[base,open])
  const recommended=suggestedScenario(draft,defs)
  async function start(){
    setBusy(true);setStatus('')
    try{
      await save()
      const def=recommended,rev=revision()
      const key=[base,id,rev,def.id,def.revision].join('/')
      if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
      const result=await api(base+'/process-batches','POST',{id:attempt.current.id,name:('Подготовка · '+draft.title).slice(0,180),definitionId:def.id,
        definitionRevision:def.revision,materials:[{id,revision:rev}],tokenLimit:null})
      setStatus('Запущена подготовка по сохранённой редакции. Пакет '+result.id)
    }catch(e){setStatus(e.message)}finally{setBusy(false)}
  }
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Предлагаемый производственный сценарий</summary>
    {recommended?<><p>{recommended.blueprint.name}</p><ol>{recommended.blueprint.steps.map(s=><li key={s.id}>{s.label}</li>)}</ol>
      <button type="button" className="secondary" disabled={busy||!draft.title.trim()} onClick={start}>Сохранить текущие сведения и запустить сценарий</button></>:<p>Для предложения нужен сохранённый сценарий ручного запуска.</p>}
    <p role="status">{status}</p></details>
}
