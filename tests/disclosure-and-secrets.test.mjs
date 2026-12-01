import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {drizzle} from 'drizzle-orm/node-postgres'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {externalAssetAllowed,externalMaterialAllowed,detectSensitivity,tagAiOperation} from '../server/data-policy.mjs'
import {readManagedSecret} from '../server/managed-secrets.mjs'

test('согласование чувствительных материалов и наследование ограничений исходника',async t=>{
  const {request,actor,pool,org,prefix}=await temporaryEditorialApi(t)
  const db=drizzle(pool),id=randomUUID(),original=randomUUID(),copy=randomUUID()
  const draft={title:'Выезд школьников',organization:org,status:'draft',platform:'telegram',platforms:['telegram'],date:'',time:'',body:'Встреча в музее',dataClass:'public'}
  const {revision}=await request('/posts/'+id,'PUT',draft)
  assert.deepEqual(detectSensitivity('Для служебного пользования, 45.12345, 37.12345. Почта press@example.org'),['personal','restricted','habitat'])
  const base='/posts/'+id, report=await request(base+'/disclosure')
  assert.deepEqual(report.flags,['minor']);assert.equal(report.allowed,false)
  assert.equal(await externalMaterialAllowed(db,org,id),false)
  await request(base+'/workflow','POST',{revision,kind:'mark_ready'},409)
  const decided=await request(base+'/disclosure','POST',{revision,digest:report.digest,reason:'Обезличенный совместный выезд'})
  assert.equal(decided.allowed,true)
  await request(base+'/workflow','POST',{revision,kind:'mark_ready'})
  const saved=await request(base,'PUT',{...draft,revision,body:'Обновление текста'})
  assert.equal((await request(base+'/disclosure')).allowed,false)
  await request(base+'/disclosure','POST',{revision:saved.revision,digest:report.digest,reason:'Предыдущее решение'},409)
  await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,data_class) VALUES($1,$2,'test.jpg',20,'clean','restricted'),($3,$2,'copy.jpg',20,'clean','public')",[original,org,copy])
  await pool.query('UPDATE assets SET source_asset_id=$1 WHERE id=$2',[original,copy])
  assert.equal(await externalAssetAllowed(db,org,copy),false)
  const job=randomUUID()
  await pool.query("UPDATE materials SET title='Выезд',content=jsonb_set(content,'{intakeAssetIds}',$2::jsonb) WHERE id=$1",[id,JSON.stringify([copy])])
  await db.transaction(async tx=>{
    await tagAiOperation(tx,{materialId:id,organization:org},true)
    await tx.execute(sql`INSERT INTO ai_operations(id,org_id,actor_id,action) VALUES(${job},${org},${actor},'review')`)
  })
  assert.deepEqual((await pool.query('SELECT material_id,data_class FROM ai_operations WHERE id=$1',[job])).rows[0],{material_id:id,data_class:'restricted'})
  const assetPolicy=await request('/assets/'+original+'/policy')
  await request('/assets/'+original+'/policy','PUT',{dataClass:'public',flags:[],revision:assetPolicy.revision})
  assert.equal(await externalAssetAllowed(db,org,copy),true)
  const member=randomUUID()
  await pool.query("INSERT INTO users VALUES($1,'colleague','fixture',false)",[member])
  await pool.query("INSERT INTO memberships VALUES($1,$2,'editor')",[member,org])
  await request(prefix+'/members/'+member,'PATCH',{previous:'editor',role:'approver'})
  const record=(await request(prefix+'/security-log')).events.find(e=>e.action==='membership.update'&&e.resource===member)
  assert.deepEqual(record.details,{previousRole:'editor',role:'approver'});assert.equal(record.login,'owner')
  assert.equal(actor.length,36)
})

test('администратор переключает и отзывает зашифрованный ключ, работник видит активную версию',async t=>{
  const alias='TELEGRAM_TOKEN_PARKS',env={ROTATABLE_SECRET_ALIASES:alias,CONTENT_SECRET_MASTER_KEY:randomBytes(32).toString('base64'),[alias]:'fixture-initial'}
  const {request,actor,pool,prefix,root}=await temporaryEditorialApi(t,env)
  const base=prefix+'/managed-credentials'
  await request(base,'GET',null,403)
  await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[actor])
  const next=randomUUID(),options={...env,FILE_ROOT:root},url=base+'/'+alias
  const staged=await request(url,'PUT',{action:'stage',value:next,revision:0})
  assert.equal(readManagedSecret(options,alias),'fixture-initial')
  assert.equal(JSON.stringify(staged).includes(next),false)
  assert.equal((await readFile(join(root,'.credentials',alias+'.json'),'utf8')).includes(next),false)
  await request(url,'PUT',{action:'activate',revision:0},409)
  const active=await request(url,'PUT',{action:'activate',revision:staged.revision})
  assert.equal(readManagedSecret(options,alias),next)
  await request(url,'PUT',{action:'revoke',revision:active.revision})
  assert.equal(readManagedSecret(options,alias),undefined)
  const [record]=(await request(base)).credentials
  assert.deepEqual(record.history.map(h=>h.action),['revoke','activate','stage'])
})
