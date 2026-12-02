export const channelNetwork=key=>String(key||'').split('~',1)[0]
export function channelEnvironment(org,key){
  const [,address]=String(key).split('~')
  return address?'CH_'+address.replaceAll('-','').toUpperCase():org.toUpperCase()
}
export function channelNames(channels,org,names){
  return Object.fromEntries(channels.filter(c=>org==='all'||org===c.org_id).map(c=>[
    c.platform,c.display_name||names[channelNetwork(c.platform)]||c.platform
  ]))
}

export function calendarEditions(post,selected='all'){
  if(!post.channelSchedule||!Object.keys(post.channelSchedule).length)return [post]
  const groups=new Map()
  for(const key of post.platforms||[post.platform]){
    if(selected!=='all'&&selected!==key)continue
    const slot=post.channelSchedule[key]||post
    const date=slot.date||'',time=slot.time||'',group=date+'T'+time
    if(!groups.has(group))groups.set(group,{...post,date,time,calendarOriginal:post,platforms:[]})
    groups.get(group).platforms.push(key)
  }
  return [...groups.values()]
}
