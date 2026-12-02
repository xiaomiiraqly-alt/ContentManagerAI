import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerSecurityLog(app,db,user,fail){
  const readOnly=['GET','HEAD','OPTIONS']
  app.addHook('onResponse',async(req,res)=>{
    const route=req.routeOptions.url
    if(!route?.startsWith('/api/') || (readOnly.includes(req.method) && res.statusCode<400))return
    const params=req.params??{}
    const org=route.startsWith('/api/organizations/:id/')?params.id:
      route.startsWith('/api/organizations/:org/')?params.org:null
    const resource=params.account??params.member??params.id??params.link??null
    // Store route templates, never bodies, cookies, query strings or invitation tokens.
    const action=req.method+' '+route+(route.endsWith('/accounts/:account') && ['reset','disable','enable','revoke-sessions'].includes(req.body?.action)?' '+req.body.action:'')
    try{
      await db.execute(sql`INSERT INTO security_events(request_id,actor,org_id,action,resource,http_status)
        VALUES(${req.id},${req.auditActor??null},(SELECT id FROM organizations WHERE id=${org??null}),
        ${action},${typeof resource==='string'?resource.slice(0,120):null},${res.statusCode})`)
    }catch(error){req.log.error({code:error.code||error.name,requestId:req.id},'Не записано событие журнала')}
  })
  app.get('/api/organizations/:id/security-log',async req=>{
    const actor=await user(req),org=req.params.id
    const {before,global,errors}=z.object({before:z.string().regex(/^\d{1,19}$/).optional(),global:z.enum(['1','0']).default('0'),errors:z.enum(['1','0']).default('0')}).parse(req.query)
    return db.transaction(async tx=>{
      const admin=await tx.execute(sql`SELECT 1 FROM memberships WHERE org_id=${org} AND role='admin' AND user_id=${actor.id} FOR SHARE`)
      if(!admin.rowCount)fail(403,'Требуются права администратора.')
      if(global==='1' && (await tx.execute(sql`SELECT 1 FROM organizations o WHERE NOT EXISTS(
        SELECT 1 FROM memberships m WHERE m.org_id=o.id AND m.user_id=${actor.id} AND m.role='admin') LIMIT 1`)).rowCount)
        fail(403,'Системный журнал доступен администратору всех организаций.')
      const rows=(await tx.execute(sql`SELECT e.id,e.happened_at,e.action,e.resource,e.details,e.http_status,e.request_id,u.login
        FROM security_events e LEFT JOIN users u ON u.id=e.actor
        WHERE ${global==='1'?sql`true`:sql`e.org_id=${org}`} AND ${before?sql`e.id<${before}::bigint`:sql`true`}
        AND ${errors==='1'?sql`e.http_status>=400`:sql`true`} ORDER BY e.id DESC LIMIT 51`)).rows
      return {events:rows.slice(0,50),more:rows.length>50}
    })
  })
}

export async function registerRetentionWorker(boss,pool){
  const name='maintenance-retention'
  await boss.createQueue(name)
  await boss.schedule(name,'17 2 * * *',{}, {tz:'UTC'})
  return boss.work(name,async()=>{
    await pool.query("DELETE FROM security_events WHERE happened_at<now()-interval '180 days'")
    await pool.query("DELETE FROM account_links WHERE expires_at<now()-interval '30 days'")
    await pool.query('DELETE FROM sessions WHERE expires_at<now()')
    for(const table of ['deferred_job_events','process_step_events']){
      await pool.query("DELETE FROM "+table+" WHERE happened_at<now()-interval '180 days'")
    }
    await pool.query("DELETE FROM ai_result_cache WHERE cached_at<now()-interval '30 days'")
    await pool.query("DELETE FROM ai_operations WHERE finished_at<now()-interval '365 days'")
  })
}
