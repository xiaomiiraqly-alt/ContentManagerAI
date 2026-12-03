import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {editorialTasks} from '../src/editorial-tasks.js'

const channelOperations=['generate','adapt','hashtags','revise','review',...Object.keys(editorialTasks)]

const assignment=z.strictObject({
  channelId:z.string().min(1).max(128),
  operation:z.enum(channelOperations),
  providerId:z.uuid().nullable(),
  model:z.string().trim().min(1).max(200).optional()
}).refine(value=>value.providerId===null || value.model!==undefined)

function deny(message){
  throw Object.assign(new Error(message),{statusCode:403})
}

export async function administersAllOrganizations(db,adminOrgs){
  if(!adminOrgs.size)return false
  const {rows}=await db.execute(sql`SELECT id FROM organizations`)
  return rows.length>0 && rows.every(row=>adminOrgs.has(row.id))
}

export async function requireAiCatalogAdmin(tx,actor){
  const active=(await tx.execute(sql`SELECT id FROM users WHERE id=${actor} AND NOT disabled FOR SHARE`)).rowCount
  if(!active)deny('Общий каталог ИИ доступен владельцу.')
  const memberships=(await tx.execute(sql`SELECT org_id FROM memberships WHERE user_id=${actor} AND role='admin' FOR SHARE`)).rows
  const adminOrgs=new Set(memberships.map(row=>row.org_id))
  if(!await administersAllOrganizations(tx,adminOrgs))
    deny('Для управления общим каталогом ИИ нужны права администратора всех организаций.')
}

async function requireChannelAdmin(tx,org,actor){
  const allowed=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.org_id=${org} AND u.id=${actor} AND m.role='admin' AND NOT u.disabled FOR SHARE OF m,u`)
  if(!allowed.rowCount)deny('Настройки моделей каналов доступны администратору организации.')
}

export async function channelSelection(tx,{org,channels,operation}){
  if(!channels?.length)return undefined
  const {rows}=await tx.execute(sql`SELECT DISTINCT a.provider_id AS "providerId",a.model
    FROM ai_channel_routes a JOIN channels c ON c.id=a.channel_id
    WHERE c.org_id=${org} AND a.operation=${operation}
      AND c.platform IN (SELECT jsonb_array_elements_text(${JSON.stringify(channels)}::jsonb)) LIMIT 2`)
  return rows.length>1 ? null : rows[0]
}

export function registerAiChannelRoutes(app,db,user,fail){
  const path='/api/organizations/:id/ai-channel-routes'
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      await requireChannelAdmin(tx,org,actor.id)
      const channels=(await tx.execute(sql`SELECT id,platform,coalesce(nullif(display_name,''),platform) AS name
        FROM channels WHERE org_id=${org} ORDER BY platform,id`)).rows
      const providers=(await tx.execute(sql`SELECT p.id,p.name,
        jsonb_agg(jsonb_build_object('operation',r.operation,'model',r.model) ORDER BY r.operation,r.priority,r.model) AS routes
        FROM free_ai_providers p JOIN free_ai_routes r ON r.provider_id=p.id
        WHERE p.shared AND p.enabled AND p.removed_at IS NULL
          AND r.operation IN (SELECT jsonb_array_elements_text(${JSON.stringify(channelOperations)}::jsonb))
          AND (p.local OR (p.free_confirmed AND r.free_confirmed AND r.allow_external))
        GROUP BY p.id,p.name ORDER BY p.name,p.id`)).rows
      const assignments=(await tx.execute(sql`SELECT a.channel_id AS "channelId",a.operation,
        a.provider_id AS "providerId",a.model FROM ai_channel_routes a JOIN channels c ON c.id=a.channel_id
        WHERE c.org_id=${org} ORDER BY c.id,a.operation`)).rows
      return {channels,providers,assignments}
    })
  })

  app.put(path,async req=>{
    const actor=await user(req),org=req.params.id,input=assignment.safeParse(req.body)
    if(!input.success)fail(422,'Выберите канал, операцию и модель.')
    const {channelId,operation,providerId,model}=input.data
    return db.transaction(async tx=>{
      await requireChannelAdmin(tx,org,actor.id)
      await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR UPDATE`)
      const channel=(await tx.execute(sql`SELECT 1 FROM channels WHERE id=${channelId} AND org_id=${org} FOR SHARE`)).rowCount
      if(!channel)fail(404,'Канал недоступен.')
      if(providerId===null){
        await tx.execute(sql`DELETE FROM ai_channel_routes WHERE channel_id=${channelId} AND operation=${operation}`)
        return {channelId,operation,providerId}
      }
      const route=(await tx.execute(sql`SELECT 1 FROM free_ai_providers p JOIN free_ai_routes r ON r.provider_id=p.id
        WHERE p.id=${providerId} AND p.shared AND p.enabled AND p.removed_at IS NULL
          AND r.operation=${operation} AND r.model=${model}
          AND (p.local OR (p.free_confirmed AND r.free_confirmed AND r.allow_external)) FOR SHARE OF p,r`)).rowCount
      if(!route)fail(422,'Модель не доступна для этой операции в общем каталоге.')
      await tx.execute(sql`INSERT INTO ai_channel_routes(channel_id,operation,provider_id,model)
        VALUES(${channelId},${operation},${providerId},${model})
        ON CONFLICT(channel_id,operation) DO UPDATE SET provider_id=excluded.provider_id,model=excluded.model`)
      return {channelId,operation,providerId,model}
    })
  })
}
