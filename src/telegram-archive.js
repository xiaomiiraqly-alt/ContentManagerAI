import {channelNetwork} from './channel-address.js'
// Telegram Desktop exports a single public/private channel with numeric id and rich text runs.
export function telegramArchive(data,channel){
  const target=String(channel?.external_id??'')
  if(channelNetwork(channel?.platform)!=='telegram' || !/^-100\d+$/.test(target) ||
     !['public_channel','private_channel'].includes(data?.type) || String(data.id)!==target.slice(4) || !Array.isArray(data.messages))
    throw new Error('Выгрузите один канал в Telegram Desktop и выберите канал панели с тем же внешним ID.')
  return data.messages.flatMap(m=>{
    if(m.type!=='message')return []
    const text=Array.isArray(m.text)?m.text.map(run=>typeof run==='string'?run:run.text??'').join(''):m.text
    const attachments=[]
    for(const key of ['photo','file']){
      const path=m[key]
      if(typeof path==='string' && path && !path.includes('..') && !path.startsWith('/') && !path.includes('\\')){
        attachments.push({kind:m.media_type??key,name:path.split('/').at(-1),path})
      }
    }
    const hashtags=[...new Set((text??'').match(/#[\p{L}\p{N}_]+/gu)??[])]
    const statistics={}
    for(const key of ['views','forwards'])if(Number.isSafeInteger(m[key]) && m[key]>=0)statistics[key]=m[key]
    if(!text?.trim() && !attachments.length && !m.media_type)return []
    const stamp=Number(m.date_unixtime)
    if(!Number.isSafeInteger(m.id)||m.id<=0||!Number.isSafeInteger(stamp)||stamp<=0)throw new Error('Выгрузка содержит запись без даты или ID.')
    return [{externalId:String(m.id),text:text??'',attachments,statistics,hashtags,publishedAt:new Date(stamp*1000).toISOString(),url:'https://t.me/c/'+data.id+'/'+m.id}]
  })
}
