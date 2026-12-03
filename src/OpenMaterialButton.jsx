import {useId,useRef,useState} from 'react'

export function OpenMaterialButton({id,onOpen,children,className,disabled=false}){
  const lock=useRef(false),hint=useId()
  const [opening,setOpening]=useState(false),[error,setError]=useState('')
  async function open(){
    if(disabled || lock.current)return
    lock.current=true;setOpening(true);setError('')
    try{await onOpen(id)}
    catch(e){setError(e instanceof TypeError?'Не удалось открыть материал. Проверьте соединение и повторите.':e.message||'Не удалось открыть материал. Повторите попытку.')}
    finally{lock.current=false;setOpening(false)}
  }
  return <>
    <button type="button" className={className} disabled={disabled||opening} aria-busy={opening||undefined}
      aria-describedby={error?hint:undefined} onClick={open}>{opening?'Открываем материал…':children}</button>
    {error && <span id={hint} role="alert" className="material-open-error">{error}</span>}
  </>
}
