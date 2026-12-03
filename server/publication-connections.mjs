import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {channelEnvironment} from '../src/channel-address.js'
import {requireWorkspaceOwner} from './owner-access.mjs'
import {publicationCredential,savePublicationCredential} from './publication-credentials.mjs'
import {readManagedSecret} from './managed-secrets.mjs'

const path='/api/connections/publication-channels'
const base=z.strictObject({revision:z.int().nonnegative()})
const save=base.extend({target:z.string().trim().min(1).max(180),token:z.string().trim().min(1).max(2048).regex(/^\S+$/)})
const networks=sql`c.network IN ('vk','max','telegram')`
const fields=sql`c.id,c.org_id,c.platform,c.network,c.external_id AS target,c.display_name AS name,o.name AS organization`
const targets={telegram:/^-100[0-9]+$/,vk:/^-?[1-9]\d*$/,max:/^-?[1-9]\d*$/}
function binding(channel){
  const prefix=channel.network.toUpperCase(),suffix=channelEnvironment(channel.org_id,channel.platform)
  return {key:prefix+'_'+suffix,token:prefix+'_TOKEN_'+suffix,target:prefix+'_TARGET_'+suffix}
}
function describe(env,channel){
  const names=binding(channel),record=publicationCredential(env,names.key)
  const configured=record?Boolean(record.encrypted):Boolean(readManagedSecret(env,names.token))
  const boundTarget=record?record.target:env[names.target]
  return {...channel,revision:record?.revision||0,configured,matched:Boolean(configured&&boundTarget&&channel.target===boundTarget)}
}
export function registerPublicationConnections(app,db,user,fail,env=process.env){
  app.get(path,async req=>{
    const actor=await user(req)
    return db.transaction(async tx=>{
      await requireWorkspaceOwner(tx,actor,fail)
      const rows=(await tx.execute(sql`SELECT ${fields} FROM channels c JOIN organizations o ON o.id=c.org_id
        WHERE ${networks} ORDER BY o.name,c.network,c.id`)).rows
      return rows.map(row=>describe(env,row))
    })
  })
  async function change(req,remove){
    const actor=await user(req)
    return db.transaction(async tx=>{
      await requireWorkspaceOwner(tx,actor,fail)
      const input=(remove?base:save).parse(req.body)
      const channel=(await tx.execute(sql`SELECT ${fields} FROM channels c JOIN organizations o ON o.id=c.org_id
        WHERE c.id=${req.params.id} AND ${networks} FOR UPDATE OF c`)).rows[0]
      if(!channel)fail(404,'Канал не найден.')
      const names=binding(channel)
      if((publicationCredential(env,names.key)?.revision||0)!==input.revision)fail(409,'Ключ уже изменился. Обновите список каналов.')
      if(!remove){
        if(input.target!==channel.target)fail(409,'Адресат канала изменился. Обновите список каналов.')
        if(!targets[channel.network].test(input.target))fail(422,'Проверьте числовой идентификатор в настройках канала.')
        if(channel.network==='telegram'&&!/^\d{1,20}:[A-Za-z0-9_-]{16,230}$/.test(input.token))fail(422,'Введите полный токен бота Telegram.')
      }
      savePublicationCredential(env,names.key,input.revision+1,remove?null:input.target,remove?null:input.token)
      return describe(env,channel)
    })
  }
  app.put(path+'/:id',req=>change(req,false))
  app.delete(path+'/:id',req=>change(req,true))
}
