import {useEffect,useRef,useState} from 'react'
import {api} from './Access'
import {readRecovery} from './editor-recovery'

const postRoute=id=>'#post/'+(id?encodeURIComponent(id):'new')
const isPost=hash=>hash.startsWith('#post/')

export function usePostPage(workspace,initialPosts,newDraft){
  const [recovery,setRecovery]=useState(()=>readRecovery(workspace,initialPosts))
  const [section,setSection]=useState(()=>location.hash)
  const [post,setPost]=useState(null)
  const [loadError,setLoadError]=useState('')
  const [retry,setRetry]=useState(0)
  const leaveEditorRef=useRef(null)
  const active=useRef(section)
  const loaded=useRef(null)
  const opener=useRef(null)
  const approvedDestination=useRef(null)
  const makeDraft=useRef(newDraft)
  makeDraft.current=newDraft
  const origin=isPost(section)?(history.state?.postOrigin??'#calendar'):section

  function display(hash){
    active.current=hash
    setSection(hash)
    if(!isPost(hash)){
      loaded.current=null
      setPost(null)
      setRecovery(null)
      setLoadError('')
    }
  }
  function open(item){
    const hash=postRoute(item.id)
    opener.current={element:document.activeElement,y:window.scrollY,section:active.current||'#calendar'}
    const state={postOrigin:active.current||'#calendar'}
    if(!item.id)state.postDefaults={date:item.date,organization:item.organization,platforms:item.platforms}
    history.pushState(state,'',hash)
    loaded.current=hash
    setPost(item)
    setLoadError('')
    display(hash)
    window.scrollTo(0,0)
  }
  function close(){
    if(!isPost(active.current))return
    const from=history.state?.postOrigin
    // The editor has already saved or explicitly discarded changes.
    leaveEditorRef.current=null
    if(from!=null){
      approvedDestination.current=from||'#calendar'
      history.back()
    }else{
      const target=from||'#calendar'
      history.replaceState(null,'',target)
      display(target)
    }
  }
  function followTo(next,state){
    if(next===active.current)return
    const go=()=>{
      if(state){
        history.pushState(state,'',next)
        display(next)
        window.scrollTo(0,0)
      }else{
        approvedDestination.current=next
        location.hash=next
      }
    }
    if(isPost(active.current)&&leaveEditorRef.current)leaveEditorRef.current(go)
    else go()
  }
  function keepSavedAddress(id){
    if(active.current!==postRoute(null))return
    const hash=postRoute(id)
    history.replaceState(history.state,'',hash)
    loaded.current=hash
    display(hash)
  }
  useEffect(()=>{
    if(recovery){
      const hash=postRoute(recovery.post.id??(recovery.revision!=null?recovery.id:null))
      if(location.hash!==hash){
        if(isPost(location.hash))history.replaceState(history.state,'',hash)
        else history.pushState({postOrigin:location.hash||'#calendar'},'',hash)
      }
      loaded.current=hash
      setPost(recovery.post)
      display(hash)
    }
    function navigate(){
      const next=location.hash
      const previous=active.current
      if(next===previous)return
      const approved=approvedDestination.current===(next||'#calendar')
      approvedDestination.current=null
      if(isPost(previous)&&leaveEditorRef.current&&!approved){
        // A browser Back action has already moved the address. Keep the draft visible until it can leave.
        history.pushState({postOrigin:next||'#calendar'},'',previous)
        leaveEditorRef.current(()=>{
          approvedDestination.current=next||'#calendar'
          history.back()
        })
        return
      }
      display(next)
      if(isPost(previous)&&opener.current?.section===(next||'#calendar')){
        const {element,y}=opener.current
        opener.current=null
        requestAnimationFrame(()=>{window.scrollTo(0,y);if(element?.isConnected)element.focus({preventScroll:true})})
      }else{
        opener.current=null
        window.scrollTo(0,0)
      }
    }
    function follow(event){
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
      const anchor=event.target.closest?.('a[href^="#"]')
      if(!anchor||!isPost(active.current)||!leaveEditorRef.current)return
      const next=anchor.getAttribute('href')
      if(next===active.current||next==='#work-content')return
      event.preventDefault()
      followTo(next)
    }
    window.addEventListener('hashchange',navigate)
    document.addEventListener('click',follow)
    return ()=>{window.removeEventListener('hashchange',navigate);document.removeEventListener('click',follow)}
  },[])

  useEffect(()=>{
    if(!isPost(section)||loaded.current===section)return
    let current=true
    setLoadError('')
    setPost(null)
    if(section===postRoute(null)){
      loaded.current=section
      const defaults=history.state?.postDefaults
      const draft=makeDraft.current(defaults?.date||'')
      if(defaults&&workspace.organizations.some(org=>org.id===defaults.organization)){
        draft.organization=defaults.organization
        draft.platforms=(defaults.platforms??[]).filter(key=>workspace.channels.some(ch=>ch.org_id===draft.organization&&ch.platform===key))
      }
      setPost(draft)
    }else{
      let id
      try{id=decodeURIComponent(section.slice(6))}catch{setLoadError('Адрес материала повреждён.');return}
      if(!/^[a-z\d_-]+$/i.test(id)){setLoadError('Адрес материала повреждён.');return}
      api('/posts/'+encodeURIComponent(id)).then(item=>{
        if(!current)return
        if(!item || item.id!==id)throw new Error('Материал недоступен.')
        loaded.current=section
        setPost(item)
      }).catch(error=>{if(current)setLoadError(error.message||'Не удалось загрузить материал.')})
    }
    return ()=>{current=false}
  },[section,retry])
  return {section,origin,editing:isPost(section),post,recovery,open,close,followTo,update:setPost,keepSavedAddress,
    leaveEditorRef,loadError,retry:()=>setRetry(value=>value+1)}
}
