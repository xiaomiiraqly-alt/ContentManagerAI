import {useEffect, useState} from 'react'
import {zipSync} from 'fflate'

function Thumbnail({blob}) {
  const [url,setUrl]=useState('')
  useEffect(()=>{
    const next=URL.createObjectURL(blob)
    setUrl(next)
    return ()=>URL.revokeObjectURL(next)
  },[blob])
  return url && <img src={url} alt="" width="56" height="56" className="object-contain"/>
}

export function saveBlob(blob,filename) {
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export default function CarouselPanel({canvas,ready,filename,onLockFormat,sourceName}) {
  const [cards,setCards]=useState([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function addCard() {
    setBusy(true)
    setError('')
    try {
      const blob=await new Promise(resolve=>canvas.current.toBlob(resolve,'image/png'))
      if (!blob) throw new Error('Не удалось сохранить кадр')
      const card={id:crypto.randomUUID(),blob,label:sourceName}
      setCards(previous=>[...previous,card])
    } catch {setError('Не удалось добавить карточку. Повторите попытку.')}
    finally {setBusy(false)}
  }
  useEffect(()=>{onLockFormat(cards.length>0 || busy)},[cards.length,busy,onLockFormat])
  function move(index,offset) {
    setCards(previous=>{
      const next=[...previous]
      const [card]=next.splice(index,1)
      next.splice(index+offset,0,card)
      return next
    })
  }
  async function download() {
    setBusy(true)
    setError('')
    try {
      const entries={}
      for(const [index,card] of cards.entries()) {
        entries[String(index+1).padStart(3,'0')+'.png']=new Uint8Array(await card.blob.arrayBuffer())
      }
      saveBlob(new Blob([zipSync(entries,{level:0})],{type:'application/zip'}),filename+'.zip')
    } catch {setError('Не удалось собрать архив карусели.')}
    finally {setBusy(false)}
  }
  return <section aria-label="Карусель">
    <button type="button" className="secondary" disabled={!ready || busy} onClick={addCard}>Добавить текущий кадр в карусель</button>
    {cards.length>0 && <>
      <p>Карточки в порядке публикации. Серия хранится до закрытия редактора.</p>
      <ol>{cards.map((card,index)=><li key={card.id} className="flex flex-wrap items-center gap-2">
        <Thumbnail blob={card.blob}/><span>{index+1}. {card.label}</span>
        <button type="button" disabled={busy || index===0} onClick={()=>move(index,-1)} aria-label={'Переместить выше карточку '+(index+1)}>↑</button>
        <button type="button" disabled={busy || index===cards.length-1} onClick={()=>move(index,1)} aria-label={'Переместить ниже карточку '+(index+1)}>↓</button>
        <button type="button" disabled={busy} onClick={()=>setCards(previous=>previous.filter(item=>item.id!==card.id))}>Убрать</button>
      </li>)}</ol>
      <button type="button" disabled={busy} className="secondary" onClick={download}>Скачать карусель ZIP ({cards.length})</button>
    </>}
    {error && <span role="alert">{error}</span>}
  </section>
}
