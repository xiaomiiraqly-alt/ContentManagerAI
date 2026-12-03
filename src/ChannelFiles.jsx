import VideoExport from './VideoExport'
import {MediaPicker} from './MediaLibrary'
import {originalSizeHint} from './original-upload'
import {PhotoVariant} from './PhotoVariant'
import {AssetRights} from './AssetRights'
import {useState} from 'react'
import {zipSync,strToU8} from 'fflate'
import {saveBlob} from './CarouselPanel'
import {platforms} from './calendar'
import {channelNetwork} from './channel-address'
import {api} from './Access'
import {detectSensitivity} from './sensitivity'
import {plainText,publicationText,effectivePlatformFiles} from './editor-data'

function archiveName(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,160) || 'file'
}

function rightsText(name,rights){
  return [name,'Автор: '+(rights.author||'не указан'),'Источник: '+(rights.source||'не указан'),
    ...(rights.sourceDate?['Дата источника: '+rights.sourceDate]:[]),'Условия: '+(rights.terms||'не указаны'),
    rights.verified?'Проверено редактором':'Ожидает проверки'].join('\n')
}

export async function makePackage(post,platform,{approved=false,materialId=post.id}={}) {
  if(post.image && !post.imageAssetId)throw new Error('Прикрепите оригинал общего изображения для выдачи комплекта.')
  const entries={'post.txt':strToU8(plainText(publicationText(post,platform)))}
  const originals=[],captions=[],attributions=[],changedRights=[]
  for(const [index,file] of effectivePlatformFiles(post,platform).entries()){
    const path='/assets/'+file.id
    const asset=await api(path)
    if(asset.state!=='clean')throw new Error('Файл «'+asset.name+'» недоступен для выдачи. Проверьте состояние оригинала.')
    const expected=approved?post.approvedFiles?.[file.id]:null
    if(approved && post.approvedFiles && !expected)throw new Error('Вложение отсутствует в согласованной версии.')
    if(expected?.sha256 && asset.sha256!==expected.sha256)throw new Error('Файл «'+asset.name+'» отличается от согласованной версии.')
    const base=path+'/publication-copy?sha256='+encodeURIComponent(asset.sha256)+(materialId?'&materialId='+encodeURIComponent(materialId):'')
    const copy=await api(base+'&info=1')
    const name=String(index+1).padStart(2,'0')+'-'+archiveName(copy.name)
    const download='/api'+base+'&copy='+encodeURIComponent(copy.sha256)
    originals.push({name,originalName:asset.name,bytes:copy.bytes,sha256:copy.sha256,sourceSha256:asset.sha256,download})
    const latest=await api(path+'/rights')
    const rights=approved?expected?.rights:latest
    if(rights?.revision)attributions.push(rightsText(name,rights))
    if(approved && latest.revision && latest.revision!==rights?.revision)changedRights.push(rightsText(name,latest))
    if(file.caption)captions.push(name+'\n'+file.caption)
  }
  const totalBytes=originals.reduce((sum,file)=>sum+Number(file.bytes),0)
  const separate=totalBytes>20*1024*1024
  if(separate){
    const manifest={title:post.title,platform,revision:post.revision,files:originals}
    entries['originals.json']=strToU8(JSON.stringify(manifest,null,2))
  }else{
    for(const file of originals){
      const response=await fetch(file.download)
      if(!response.ok)throw new Error('Не удалось получить оригинал «'+file.originalName+'».')
      const bytes=new Uint8Array(await response.arrayBuffer())
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
      if(Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('')!==file.sha256)
        throw new Error('Контрольная сумма файла «'+file.originalName+'» не совпала.')
      entries[file.name]=bytes
    }
  }
  if(captions.length)entries['captions.txt']=strToU8(captions.join('\n\n'))
  if(attributions.length)entries['rights.txt']=strToU8(attributions.join('\n\n'))
  if(changedRights.length)entries['rights-current.txt']=strToU8('Сведения обновлены после согласования. Перед размещением сверьте условия использования.\n\n'+changedRights.join('\n\n'))
  const filename=archiveName(post.title)+'-'+platform+(separate?'-тексты':'')+'.zip'
  saveBlob(new Blob([zipSync(entries,{level:0})],{type:'application/zip'}),filename)
  return separate?originals:null
}

export function PackageOriginals({files,platform,label=platforms[channelNetwork(platform)]??platform}){
  if(!files)return null
  return <section aria-label={'Файлы комплекта для '+label}>
    <p>Текст и список файлов собраны в ZIP. Скачайте файлы в порядке размещения. Фотографии подготовлены без метаданных исходника.</p>
    <ol>{files.map((file,index)=><li key={file.name}>
      <a href={file.download} download>{index+1}. {file.originalName} · {(file.bytes/1024/1024).toLocaleString('ru-RU',{maximumFractionDigits:1})} МБ</a>
    </li>)}</ol>
  </section>
}

export function ChannelPackage({draft,platform,label=platforms[channelNetwork(platform)]??platform,savePackageDraft,disabled,onPacking}){
  const [manual,setManual]=useState(null)
  const [packing,setPacking]=useState(false)
  const [message,setMessage]=useState('')
  const fileOrder=effectivePlatformFiles(draft,platform).map(file=>file.id).join(',')
  async function download() {
    setManual(null)
    setPacking(true);onPacking?.(true);setMessage('')
    try {
      const approved=['ready','published'].includes(draft.status)
      if(draft.dataClass==='restricted')throw new Error('Выпуск ограничен классом материала.')
      const sensitive=detectSensitivity(publicationText(draft,platform)).length||draft.sensitivityFlags?.length
      if(sensitive&&!approved)throw new Error('Сохраните и согласуйте редакцию с чувствительными сведениями.')
      if(approved&&!(await api('/posts/'+draft.id+'/disclosure')).allowed)throw new Error('Требуется допуск материала к публикации.')
      const source=approved?await api('/posts/'+draft.id+'/approvals/'+draft.revision):draft
      const materialId=approved?draft.id:await savePackageDraft()
      const originals=await makePackage(source,platform,{approved,materialId})
      if(originals)setManual({fileOrder,originals})
    }
    catch(error){setMessage(error.message)}
    finally {setPacking(false);onPacking?.(false)}
  }
  return <>
    <button className="secondary" type="button" disabled={packing || disabled} onClick={download}>
      {packing?'Собираем архив…':'Скачать комплект для '+label}
    </button>
    <PackageOriginals platform={platform} label={label} files={manual?.fileOrder===fileOrder?manual.originals:null}/>
    {message && <small role="alert">{message}</small>}
  </>
}

export default function ChannelFiles({draft,platform,label=platforms[channelNetwork(platform)]??platform,savePackageDraft,onChange,onAttachVariant,upload,setUploading,uploading,disabled}) {
  const [message,setMessage]=useState('')
  const [progress,setProgress]=useState('')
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
        const asset=await upload(file,draft.organization,setProgress)
        if(!files.some(item=>item.id===asset.id) && !added.some(item=>item.id===asset.id))
          added.push({id:asset.id,name:file.name,caption:''})
      }
    } catch(error){setMessage(error.message)}
    finally {
      setProgress('')
      if(added.length)onChange([...files,...added])
      setUploading(false)
    }
  }
  function move(index,offset) {
    const next=[...files]
    next.splice(index+offset,0,next.splice(index,1)[0])
    onChange(next)
  }
  return <section aria-label={'Вложения для '+label} className="grid gap-2">
    <details><summary>Вложения для {label} · {files.length}</summary>
      <fieldset disabled={disabled || uploading || packing} className="grid gap-2">
        <label>Добавить файлы для {label}<input type="file" multiple onChange={add}/><small>{originalSizeHint}</small></label>
        <MediaPicker key={draft.organization+'/'+platform} organization={draft.organization} files={files}
          onSelect={asset=>onChange([...files,{id:asset.id,name:asset.name,caption:''}])}/>
        {files.map((file,index)=><div key={file.id} className="grid gap-1">
          {/\.(mp4|mov|m4v)$/i.test(file.name) && <VideoExport id={file.id} organization={draft.organization} onAttach={asset=>onAttachVariant(platform,asset)}/>}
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
    <ChannelPackage draft={draft} platform={platform} label={label} savePackageDraft={savePackageDraft} disabled={disabled || uploading} onPacking={setPacking}/>
    {progress && <small role="status">{progress}</small>}
    {message && <small role="alert">{message}</small>}
  </section>
}
