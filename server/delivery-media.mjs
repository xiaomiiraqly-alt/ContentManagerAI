import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {plainText,telegramCaption,effectivePlatformFiles} from '../src/editor-data.js'

export async function prepareDeliveryMedia(tx,post,organization,text,root,platform){
  const candidates=effectivePlatformFiles(post,platform)
  if((post.image && !post.imageAssetId) || !candidates.length || candidates.length>(platform==='max'?12:10))
    return {reason:'Для этого набора вложений используйте ручную выдачу'}
  const attachments=[]
  for(const file of candidates){
    const caption=platform==='telegram'?telegramCaption(attachments.length?'':text,file.caption):''
    const attachment=await loadAttachment(tx,file,post.approvedFiles?.[file.id],organization,caption,root,platform)
    if(attachment.reason)return attachment
    if(file.id===post.imageAssetId && attachment.kind!=='photo')return {reason:'Общее изображение должно быть PNG или JPEG'}
    if(platform==='vk' && attachment.kind==='video')return {reason:'Для видео VK используйте ручную выдачу'}
    attachments.push(attachment)
  }
  const documents=attachments.filter(item=>item.kind==='document').length
  if(platform!=='vk' && documents && documents!==attachments.length)return {reason:'Отправьте документы отдельно от фото и видео или используйте ручную выдачу'}
  if(platform==='max' && documents>1)return {reason:'Макс принимает один документ на публикацию'}
  return {text,attachments}
}

async function loadAttachment(tx,file,expected,organization,caption,root,platform){
  if(!expected?.sha256)return {reason:'Согласуйте версию с контрольной суммой оригинала'}
  const asset=(await tx.execute(sql`SELECT name,bytes FROM assets WHERE id=${file.id} AND org_id=${organization}
    AND sha256=${expected.sha256} AND state='clean' FOR SHARE`)).rows[0]
  if(!asset)return {reason:'Оригинал недоступен или ещё не прошёл проверку'}
  if(asset.bytes>20*1024*1024)return {reason:'Вложение превышает 20 МБ. Используйте ручную выдачу'}

  if(platform==='telegram' && Array.from(plainText(caption)).length>1024)return {reason:'Подпись к вложению превышает 1024 символа'}
  let bytes
  try{bytes=await readFile(resolve(root,file.id))}catch{return {reason:'Не удалось прочитать оригинал'}}
  if(bytes.length!==asset.bytes || createHash('sha256').update(bytes).digest('hex')!==expected.sha256)
    return {reason:'Оригинал отличается от согласованной версии'}
  const png=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
  const jpeg=bytes.subarray(0,3).toString('hex')==='ffd8ff'
  let kind='document',mime='application/octet-stream'
  if(png || jpeg){
    if(platform==='telegram' && asset.bytes>10*1024*1024)return {reason:'Фото превышает 10 МБ. Используйте ручную выдачу'}
    kind='photo'
    mime=png?'image/png':'image/jpeg'
  }else if(/\.mp4$/i.test(expected.name)){
    if(bytes.length<16 || bytes.toString('ascii',4,8)!=='ftyp')return {reason:'Файл MP4 не распознан. Проверьте оригинал'}
    kind='video'
    mime='video/mp4'
  }
  return {kind,caption,blob:new Blob([bytes],{type:mime}),name:expected.name}
}