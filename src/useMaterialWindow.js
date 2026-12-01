import {useEffect,useRef,useState} from 'react'
import {api} from './Access'

export function useMaterialWindow({org,from,to,q,platform,rubric,status,format,analytics,active,posts,setPosts}){
  const [epoch,setEpoch]=useState(0),[more,setMore]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const pending=useRef(null),live=useRef(posts)
  live.current=posts
  useEffect(()=>{
    const session={cursors:{},loading:false}
    pending.current=session
    setMore({});setError('');setBusy(active)
    if(!active)return
    const before=new Map(live.current.map(p=>[p.id,p]))
    async function page(scope,cursor){
      const params=new URLSearchParams(analytics?{scope,org}:{scope,org,from,to,platform,rubric,format,status,...(q?{q}:{})})
      if(cursor)params.set('cursor',cursor)
      return api('/posts/window?'+params)
    }
    function merge(rows,replace){
      setPosts(current=>{
        if(pending.current!==session)return current
        const local=new Map(current.map(p=>[p.id,p]))
        const merged=replace?new Map():new Map(local)
        for(const row of rows){
          const saved=local.get(row.id)
          if(!saved&&before.has(row.id))continue
          merged.set(row.id,saved&&saved.revision>row.revision?saved:row)
        }
        if(replace)for(const p of current)if(!before.has(p.id)||p!==before.get(p.id)||p.id.startsWith('example-'))merged.set(p.id,p)
        return [...merged.values()]
      })
    }
    async function read(scopes,replace){
      if(session.loading)return
      session.loading=true;setBusy(true);setError('')
      try{
        const batches=await Promise.all(scopes.map(async scope=>{
          let result=await page(scope,session.cursors[scope])
          const rows=[...result.items]
          while(analytics&&result.next&&pending.current===session){
            result=await page(scope,result.next);rows.push(...result.items)
          }
          session.cursors[scope]=result.next
          return rows
        }))
        if(pending.current===session){merge(batches.flat(),replace);setMore({...session.cursors})}
      }catch(e){if(pending.current===session)setError(e.message)}
      finally{session.loading=false;if(pending.current===session)setBusy(false)}
    }
    session.load=scope=>read([scope],false)
    const scopes=analytics?['all']:q?['search']:['calendar','bank']
    const timer=setTimeout(()=>read(scopes,true),q&&!analytics?180:0)
    return ()=>{clearTimeout(timer);if(pending.current===session)pending.current=null}
  },[active,analytics,epoch,format,from,org,platform,q,rubric,setPosts,status,to])
  return {busy,error,more,load:scope=>pending.current?.load?.(scope),refresh:()=>setEpoch(n=>n+1)}
}
