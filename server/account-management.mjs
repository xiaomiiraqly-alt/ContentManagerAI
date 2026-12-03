import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {hashPassword,verifyPassword} from './passwords.ts'
import {canManageAccount,checkStaffRole,peopleManager,staffRole,storedRole} from './people-roles.mjs'

const password=z.string().min(12).max(256)
const credentials=z.strictObject({login:z.string().trim().min(1).max(120),role:staffRole})
const hashToken=value=>createHash('sha256').update(value).digest('hex')

export function registerAccounts(app,db,user,fail){
  const base='/api/organizations/:id/account-links'
  const admin=(tx,actor,org)=>peopleManager(tx,actor,org,fail)
  async function employee(tx,actor,id,org){
    const manager=await admin(tx,actor,org)
    const target=(await tx.execute(sql`SELECT id,login,disabled FROM users WHERE id=${id} FOR UPDATE`)).rows[0]
    if(!target)fail(404,'Аккаунт недоступен.')
    // A global action on an employee must be authorized in every organization it affects.
    const memberships=(await tx.execute(sql`SELECT org_id,role,delegated_admin FROM memberships WHERE user_id=${id} ORDER BY org_id FOR SHARE`)).rows
    if(!memberships.some(row=>row.org_id===org))fail(404,'Аккаунт недоступен.')
    if(id===actor.id || memberships.some(row=>row.role==='admin' && !row.delegated_admin))fail(403,'Для этого аккаунта доступно только личное управление паролем.')
    for(const row of memberships){
      const scope=row.org_id===org?manager:await admin(tx,actor,row.org_id)
      if(row.delegated_admin)checkStaffRole(scope,'administrator',fail)
    }
    return target
  }
  async function issue(tx,actor,org,login,role,target){
    const token=randomBytes(32).toString('base64url'),id=randomUUID()
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${login},73))`)
    await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE login=${login} AND org_id=${org} AND used_at IS NULL`)
    const link=(await tx.execute(sql`INSERT INTO account_links(id,digest,org_id,issuer,login,role,target,expires_at)
      VALUES(${id},${hashToken(token)},${org},${actor.id},${login},${role},${target},now()+interval '1 hour') RETURNING expires_at`)).rows[0]
    return {id,token,expiresAt:link.expires_at}
  }
  app.get(base,async req=>{
    const actor=await user(req),org=req.params.id
    return db.transaction(async tx=>{
      const manager=await admin(tx,actor,org)
      return (await tx.execute(sql`SELECT id,login,role,expires_at,CASE WHEN l.target IS NOT NULL THEN
        ${canManageAccount(actor.id,sql`l.target`,org)} ELSE (l.role<>'administrator' OR ${manager.owner}) END AS "canRevoke"
        FROM account_links l WHERE org_id=${org}
        AND used_at IS NULL AND expires_at>now() ORDER BY created_at DESC`)).rows
    })
  })
  app.post(base,async(req,res)=>{
    const actor=await user(req),org=req.params.id,{login,role}=credentials.parse(req.body)
    const link=await db.transaction(async tx=>{
      const manager=await admin(tx,actor,org)
      checkStaffRole(manager,role,fail)
      if((await tx.execute(sql`SELECT id FROM users WHERE login=${login}`)).rowCount)fail(409,'Логин занят. Существующему сотруднику можно назначить роль в настройках.')
      return issue(tx,actor,org,login,role,null)
    })
    return res.header('Cache-Control','no-store').code(201).send(link)
  })
  app.delete(base+'/:link',async req=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.link)
    return db.transaction(async tx=>{
      const manager=await admin(tx,actor,org)
      const row=(await tx.execute(sql`SELECT role,target FROM account_links WHERE org_id=${org} AND id=${id} AND used_at IS NULL FOR UPDATE`)).rows[0]
      if(row){
        checkStaffRole(manager,row.role,fail)
        if(row.target)await employee(tx,actor,row.target,org)
      }
      await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE org_id=${org} AND id=${id} AND used_at IS NULL`)
      return {revoked:true}
    })
  })
  app.post('/api/organizations/:id/accounts/:account',async(req,res)=>{
    const actor=await user(req),org=req.params.id,id=z.uuid().parse(req.params.account)
    const {action}=z.strictObject({action:z.enum(['reset','disable','enable','revoke-sessions'])}).parse(req.body)
    const result=await db.transaction(async tx=>{
      const target=await employee(tx,actor,id,org)
      if(action==='reset'){
        if(target.disabled)fail(409,'Сначала разблокируйте аккаунт.')
        return issue(tx,actor,org,target.login,null,id)
      }
      if(action!=='revoke-sessions')await tx.execute(sql`UPDATE users SET disabled=${action==='disable'} WHERE id=${id}`)
      if(action!=='enable'){
        await tx.execute(sql`DELETE FROM sessions WHERE user_id=${id}`)
        await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE (target=${id} OR issuer=${id}) AND used_at IS NULL`)
      }
      return {saved:true}
    })
    return res.header('Cache-Control','no-store').send(result)
  })
  app.post('/api/account/redeem',{config:{rateLimit:{max:10}}},async req=>{
    const data=z.strictObject({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),password}).parse(req.body)
    return db.transaction(async tx=>{
      const link=(await tx.execute(sql`SELECT * FROM account_links WHERE digest=${hashToken(data.token)}
        AND expires_at>clock_timestamp() AND used_at IS NULL FOR UPDATE`)).rows[0]
      if(!link)fail(410,'Ссылка истекла, отозвана или уже использована.')
      const manager=await admin(tx,{id:link.issuer},link.org_id)
      checkStaffRole(manager,link.role,fail)
      if(link.target){
        const target=await employee(tx,{id:link.issuer},link.target,link.org_id)
        if(target.disabled)fail(410,'Ссылка больше недоступна.')
        await tx.execute(sql`UPDATE users SET hash=${await hashPassword(data.password)} WHERE id=${target.id}`)
        await tx.execute(sql`DELETE FROM sessions WHERE user_id=${target.id}`)
        await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE target=${target.id} AND used_at IS NULL`)
      }else{
        const id=randomUUID()
        const row=await tx.execute(sql`INSERT INTO users(id,login,hash) VALUES(${id},${link.login},${await hashPassword(data.password)})
          ON CONFLICT(login) DO NOTHING RETURNING id`)
        if(!row.rowCount)fail(409,'Логин уже занят. Попросите администратора назначить доступ.')
        await tx.execute(sql`SELECT set_config('cm.actor',${link.issuer},true),set_config('cm.request_id',${req.id},true)`)
        await tx.execute(sql`INSERT INTO memberships(user_id,org_id,role,delegated_admin)
          VALUES(${id},${link.org_id},${storedRole(link.role)},${link.role==='administrator'})`)
        await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE id=${link.id}`)
      }
      return {login:link.login}
    })
  })
  app.post('/api/account/password',{config:{rateLimit:{max:6}}},async req=>{
    const actor=await user(req),data=z.strictObject({previous:password,password}).parse(req.body)
    return db.transaction(async tx=>{
      const row=(await tx.execute(sql`SELECT hash FROM users WHERE id=${actor.id} AND NOT disabled FOR UPDATE`)).rows[0]
      if(!row || !await verifyPassword(data.previous,row.hash))fail(403,'Текущий пароль не подходит.')
      await tx.execute(sql`UPDATE users SET hash=${await hashPassword(data.password)} WHERE id=${actor.id}`)
      await tx.execute(sql`DELETE FROM sessions WHERE user_id=${actor.id}`)
      await tx.execute(sql`UPDATE account_links SET used_at=now() WHERE target=${actor.id} AND used_at IS NULL`)
      return {reauthenticate:true}
    })
  })
}
