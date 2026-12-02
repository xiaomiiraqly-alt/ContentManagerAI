import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

export function suggestedScenario(post,definitions,assetNames=[]){
  const media=Boolean(post.imageAssetId||Object.keys(post.channelFiles||{}).length||assetNames.some(name=>/\.(?:jpg|jpeg|png|webp)$/iu.test(name)))
  const document=assetNames.some(name=>/\.(?:pdf|docx|xlsx|html?|txt)$/iu.test(name))
  const normative=/правов|закон|постановлен|приказ/iu.test(post.title+' '+post.tag)
  const preferred=media?['render','quality','attach']:normative||document?['search','fact','approval']:['model','template','approval']
  const best=[...definitions].filter(d=>d.blueprint.trigger!=='calendar'&&!d.blueprint.steps.some(s=>s.kind==='delivery')).map(d=>({
    ...d,score:d.blueprint.steps.reduce((sum,s)=>sum+(preferred.includes(s.kind)?preferred.length-preferred.indexOf(s.kind):0),0)
  })).sort((a,b)=>b.score-a.score||a.blueprint.name.localeCompare(b.blueprint.name))[0]
  if(best?.score)return best
  const verify=media?'quality':normative||document?'search':'template'
  return {revision:0,blueprint:{name:media?'Проверка фото для публикации':normative||document?'Проверка документального источника':'Подготовка входящего сообщения',
    trigger:'manual',steps:[{id:'card',kind:'input',label:'Исходные сведения',needs:[],template:''},
      {id:'check',kind:verify,label:media?'Сверка прав и оригиналов':verify==='search'?'Сопоставить со справочниками':'Предварительный текст',
        needs:['card'],template:'{{card}}'},
      {id:'editor',kind:'approval',label:'Проверить и заполнить недостающие сведения',needs:['check'],template:'{{check}}'}]}}

}
export function IntakeScenario({draft,save,revision,id}){
  const [defs,setDefs]=useState([]),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false)
  const [assetNames,setAssetNames]=useState([]),[loaded,setLoaded]=useState(false)
  const fallback=useRef(new Map()),ids=(draft.intakeAssetIds||[]).join(',')
  const attempt=useRef(null),base='/organizations/'+encodeURIComponent(draft.organization)
  useEffect(()=>{if(!open)return;let active=true
    setLoaded(false)
    Promise.all([api(base+'/processes'),Promise.all(ids.split(',').filter(Boolean).slice(0,10).map(id=>api('/assets/'+id).then(a=>a.name).catch(()=>'')))])
      .then(([v,names])=>{if(active){setDefs(v.definitions);setAssetNames(names);setLoaded(true)}}).catch(e=>{if(active)setStatus(e.message)})
    return ()=>{active=false}
  },[base,open,ids])
  const recommended=loaded?suggestedScenario(draft,defs,assetNames):null
  async function start(){
    setBusy(true);setStatus('')
    try{
      await save()
      let def=recommended
      if(!def.revision){
        const kind=base+'/'+def.blueprint.name
        if(!fallback.current.has(kind))fallback.current.set(kind,crypto.randomUUID())
        def={...def,id:fallback.current.get(kind)}
        const saved=await api(base+'/processes','POST',def);def={...def,revision:saved.revision}
        setDefs(old=>[def,...old.filter(d=>d.id!==def.id)])
      }
      const rev=revision()
      const key=[base,id,rev,def.id,def.revision].join('/')
      if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()}
      const result=await api(base+'/process-batches','POST',{id:attempt.current.id,name:('Подготовка · '+draft.title).slice(0,180),definitionId:def.id,
        definitionRevision:def.revision,materials:[{id,revision:rev}],tokenLimit:null})
      setStatus('Запущена подготовка по сохранённой редакции. Пакет '+result.id)
    }catch(e){setStatus(e.message)}finally{setBusy(false)}
  }
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>Предлагаемый производственный сценарий</summary>
    {recommended?<><p>{recommended.blueprint.name}</p><ol>{recommended.blueprint.steps.map(s=><li key={s.id}>{s.label}</li>)}</ol>
      <button type="button" className="secondary" disabled={busy||!draft.title.trim()} onClick={start}>Сохранить текущие сведения и запустить сценарий</button></>:<p>Подбор сценария по источнику…</p>}
    <p role="status">{status}</p></details>
}
