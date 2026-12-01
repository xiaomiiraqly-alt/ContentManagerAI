import {PhotoVariant} from './PhotoVariant'
import {AssetRights} from './AssetRights'
import {useState} from 'react'
import {zipSync,strToU8} from 'fflate'
import {saveBlob} from './CarouselPanel'
import {platforms} from './calendar'
import {api} from './Access'
import {plainText,publicationText,effectivePlatformFiles} from './editor-data'

function archiveName(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,160) || 'file'
}

function rightsText(name,rights){
  return [name,'Автор: '+(rights.author||'не указан'),'Источник: '+(rights.source||'не указан'),
    ...(rights.sourceDate?['Дата источника: '+rights.sourceDate]:[]),'Условия: '+(rights.terms||'не указаны'),
    rights.verified?'Проверено редактором':'Ожидает проверки'].join('\n')
}

export async function makePackage(post,platform,{approved=false}={}) {
  const entries={'post.txt':strToU8(plainText(publicationText(post,platform)))}
  const files=effectivePlatformFiles(post,platform)
  const captions=[],attributions=[],changedRights=[]
  for(const [index,file] of files.entries()){
    const path='/assets/'+file.id
    const asset=await api(path)
    if(asset.state!=='clean')throw new Error('Файл «'+asset.name+'» недоступен для выдачи. Проверьте состояние оригинала.')
    const response=await fetch('/api'+path+'/download')
    if(!response.ok)throw new Error('Не удалось получить оригинал «'+asset.name+'».')
    const expected=approved?post.approvedFiles?.[file.id]:null
    if(approved && post.approvedFiles && !expected)throw new Error('Вложение отсутствует в согласованной версии.')
    const name=String(index+1).padStart(2,'0')+'-'+archiveName(expected?.name??asset.name)
    const bytes=new Uint8Array(await response.arrayBuffer())
    if(expected?.sha256){
      const hash=await crypto.subtle.digest('SHA-256',bytes)
      const actual=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
      if(actual!==expected.sha256)throw new Error('Файл «'+asset.name+'» отличается от согласованной версии.')
    }
    entries[name]=bytes
    const latest=await api(path+'/rights')
    const rights=approved?expected?.rights:latest
    if(rights?.revision)attributions.push(rightsText(name,rights))
    if(approved && latest.revision && latest.revision!==rights?.revision)changedRights.push(rightsText(name,latest))
    if(file.caption)captions.push(name+'\n'+file.caption)
  }
  if(post.image && !post.imageAssetId)throw new Error('Прикрепите оригинал общего изображения для выдачи комплекта.')
  if(captions.length)entries['captions.txt']=strToU8(captions.join('\n\n'))
  if(attributions.length)entries['rights.txt']=strToU8(attributions.join('\n\n'))
  if(changedRights.length)entries['rights-current.txt']=strToU8('Сведения обновлены после согласования. Перед размещением сверьте условия использования.\n\n'+changedRights.join('\n\n'))
  saveBlob(new Blob([zipSync(entries,{level:0})],{type:'application/zip'}),archiveName(post.title)+'-'+platform+'.zip')
}

export default function ChannelFiles({draft,platform,onChange,onAttachVariant,upload,setUploading,uploading,disabled}) {
  const [message,setMessage]=useState('')
  const [packing,setPacking]=useState(false)
  const files=draft.channelFiles?.[platform] ?? []
  async function add(event) {
    const chosen=Array.from(event.target.files)
    event.target.value=''
    if(!chosen.length)return
    if(files.length+chosen.length>10){setMessage('Для площадки можно добавить до 10 вложений.');return}
    const added=[]
    setUploading(true)
    setMessage('')
    try {
      for(const file of chosen){
        const asset=await upload(file,draft.organization)
        added.push({id:asset.id,name:file.name,caption:''})
      }
    } catch(error){setMessage(error.message)}
    finally {
      if(added.length)onChange([...files,...added])
      setUploading(false)
    }
  }
  function move(index,offset) {
    const next=[...files]
    next.splice(index+offset,0,next.splice(index,1)[0])
    onChange(next)
  }
  async function download() {
    setPacking(true);setMessage('')
    try {
      const approved=['ready','published'].includes(draft.status)
      const source=approved?await api('/posts/'+draft.id+'/approvals/'+draft.revision):draft
      await makePackage(source,platform,{approved})
    }
    catch(error){setMessage(error.message)}
    finally {setPacking(false)}
  }
  return <section aria-label={'Вложения для '+platforms[platform]} className="grid gap-2">
    <details><summary>Вложения для {platforms[platform]} · {files.length}</summary>
      <fieldset disabled={disabled || uploading || packing} className="grid gap-2">
        <label>Добавить файлы для {platforms[platform]}<input type="file" multiple onChange={add}/></label>
        {files.map((file,index)=><div key={file.id} className="grid gap-1">
          <strong>{index+1}. {file.name}</strong><AssetRights id={file.id} references={draft.imageReferences}/>
          {!file.variantOf && /\.(?:jpe?g|jfif|png|webp|avif|gif)$/i.test(file.name) &&
            <PhotoVariant sourceId={file.id} channel={platform} files={files} onAttach={onAttachVariant} disabled={disabled || uploading}/>}
          <label>Подпись к файлу {index+1}<input value={file.caption} maxLength={2000}
            onChange={e=>onChange(files.map((item,i)=>i===index?{...item,caption:e.target.value}:item))}/></label>
          <div className="flex gap-2">
            <button type="button" disabled={index===0} onClick={()=>move(index,-1)}>Выше</button>
            <button type="button" disabled={index===files.length-1} onClick={()=>move(index,1)}>Ниже</button>
            <button type="button" onClick={()=>onChange(files.filter(item=>item.id!==file.id))}>Убрать</button>
          </div>
        </div>)}
      </fieldset>
    </details>
    <button className="secondary" type="button" disabled={packing || uploading || disabled} onClick={download}>
      {packing?'Собираем архив…':'Скачать комплект для '+platforms[platform]}
    </button>
    {message && <small role="alert">{message}</small>}
  </section>
}
