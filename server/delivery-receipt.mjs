import {createHash} from 'node:crypto'
export function mediaDigest(items){
  return createHash('sha256').update(JSON.stringify(items)).digest('hex')
}
export function maxMediaKey(a){
  const v=a.payload?.photo_id??a.payload?.video_id??a.payload?.file_id??a.payload?.token
  if(v===undefined)return null
  return [a.type,String(v)]
}
