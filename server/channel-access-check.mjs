import {sql} from 'drizzle-orm'

export async function inspectChannel(platform,target,token,request=fetch){
  const signal=AbortSignal.timeout(7000)
  async function json(url,options){
    const res=await request(url,{...options,signal,redirect:'error'})
    if(!res.ok)throw Error('api')
    return res.json()
  }
  try{
    if(platform==='telegram'){
      if(!/^\d+:[A-Za-z0-9_-]+$/.test(token))return 'Неверный формат токена Telegram'
      const prefix='https://api.telegram.org/bot'+token+'/'
      const me=await json(prefix+'getMe')
      if(!me.ok || !me.result?.id)return 'Telegram не подтвердил токен'
      const member=await json(prefix+'getChatMember',{method:'POST',body:new URLSearchParams({chat_id:target,user_id:String(me.result.id)})})
      if(!member.ok)return 'Токен принят, членство в канале не подтверждено'
      const result=member.result
      return result.status==='creator'||result.can_post_messages===true?'Telegram подтвердил право публикации':'Telegram принял токен, право публикации не подтверждено'
    }
    if(platform==='vk'){
      const id=String(target).replace(/^-/,'')
      if(!/^\d+$/.test(id))return 'Для проверки VK нужен числовой идентификатор сообщества'
      const result=await json('https://api.vk.com/method/groups.getById',{method:'POST',body:new URLSearchParams({group_ids:id,fields:'can_post',access_token:token,v:'5.199'})})
      const group=(result.response?.groups||result.response)?.[0]
      if(String(group?.id)!==id)return 'VK не подтвердил доступ к сообществу'
      return group.can_post===1?'VK подтвердил доступ к стене и разрешение can_post':'VK подтвердил чтение сообщества, разрешение can_post не подтверждено'
    }
    if(platform==='max'){
      if(!/^-?\d+$/.test(target))return 'Для проверки MAX нужен числовой идентификатор чата'
      const member=await json('https://platform-api2.max.ru/chats/'+encodeURIComponent(target)+'/members/me',{headers:{Authorization:token}})
      if(!member.user_id)return 'MAX не подтвердил участие бота в чате'
      return member.is_admin||member.is_owner?'MAX подтвердил права администратора чата':'MAX подтвердил участие бота в чате'
    }
    return 'Для площадки доступна ручная выдача'
  }catch{return 'Проверка API не завершилась. Проверьте сеть и учётные данные.'}
}

export function registerChannelAccessCheck(app,db,user,fail){
  app.post('/api/operations/channels/:channel/check',async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      const c=(await tx.execute(sql`SELECT c.id,c.org_id,c.platform,c.external_id FROM channels c JOIN memberships m ON m.org_id=c.org_id
        JOIN users u ON u.id=m.user_id AND NOT u.disabled WHERE c.id=${req.params.channel} AND m.user_id=${actor.id} AND m.role='admin' FOR SHARE OF c,m,u`)).rows[0]
      if(!c)fail(403,'Для проверки требуются права администратора учреждения')
      if(!(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtext('channel-access-check'),hashtext(${c.id})) AS ok`)).rows[0].ok)fail(409,'Проверка уже выполняется')
      const recent=(await tx.execute(sql`SELECT detail FROM channel_access_checks WHERE channel_id=${c.id} AND target=${c.external_id||''} AND checked_at>now()-interval '30 seconds'`)).rows[0]
      if(recent)return recent
      const root=c.platform.toUpperCase(),suffix=c.org_id.toUpperCase()
      const target=process.env[root+'_TARGET_'+suffix],token=process.env[root+'_TOKEN_'+suffix]
      const detail=!['vk','telegram','max'].includes(c.platform)?'Для площадки доступна ручная выдача':!target||!token?'Токен или цель не настроены':target!==c.external_id?'Настроенная цель отличается от канала':await inspectChannel(c.platform,target,token)
      await tx.execute(sql`INSERT INTO channel_access_checks(channel_id,target,checked_by,detail) VALUES(${c.id},${c.external_id||''},${actor.id},${detail})
        ON CONFLICT(channel_id) DO UPDATE SET target=excluded.target,checked_by=excluded.checked_by,detail=excluded.detail,checked_at=clock_timestamp()`)
      return {detail}
    })
  })
}
