import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {launchTestBrowser} from './test-browser.mjs'

test('владелец делегирует администратора, рабочие права ограничены организациями, владение сохраняется',async t=>{
  const {actor,org,prefix,pool,request,url}=await temporaryEditorialApi(t)
  await pool.query("INSERT INTO memberships VALUES ($1,'ministry','admin')",[actor])
  const password=randomUUID(),delegatedLogin='local-admin'
  const invite=await request(prefix+'/account-links','POST',{role:'administrator',login:delegatedLogin},201)
  await request('/account/redeem','POST',{token:invite.token,password})
  const {id:delegate}=(await pool.query('SELECT id FROM users WHERE login=$1',[delegatedLogin])).rows[0]
  let session
  const call=async(path,method='GET',data,status=200)=>{
    const response=await fetch(url+'/api'+path,{method,headers:{'x-editor-request':'1',...(session?{cookie:session}:{}),
      ...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined})
    const result=await response.json()
    assert.equal(response.status,status,method+' '+path+' '+JSON.stringify(result))
    if(path==='/session')session=response.headers.get('set-cookie').split(';')[0]
    return result
  }
  await call('/session','POST',{login:delegatedLogin,password})
  const workspace=await call('/workspace')
  assert.equal(workspace.organizations.find(o=>o.id===org).isOwner,false)
  assert.equal(workspace.canManageAiCatalog,false)
  const rootRoster=await request(prefix+'/members')
  assert.equal(rootRoster.find(p=>p.id===delegate).canManageAccount,true)
  const list=await call(prefix+'/members')
  assert.equal(list.find(p=>p.id===actor).canManageRole,false)
  assert.equal(list.find(p=>p.id===delegate).canManageRole,false)
  const member=await call(prefix+'/members','POST',{login:'writer',role:'editor',password})
  await call(prefix+'/members/'+member.id,'PATCH',{previous:'editor',role:'approver'})
  await call(prefix+'/account-links','POST',{login:'delegate-2',role:'administrator'},403)
  await call(prefix+'/members/'+member.id,'PATCH',{previous:'approver',role:'administrator'},403)
  await call(prefix+'/accounts/'+actor,'POST',{action:'disable'},403)
  await request('/organizations/ministry/members/assign','POST',{login:'writer',role:'editor'})
  await call(prefix+'/accounts/'+member.id,'POST',{action:'reset'},403)
  assert.equal((await call(prefix+'/members')).find(p=>p.id===member.id).canManageAccount,false)
  const pending=await call(prefix+'/account-links','POST',{login:'pending-editor',role:'editor'},201)
  const reset=await request(prefix+'/accounts/'+delegate,'POST',{action:'reset'})
  const links=await call(prefix+'/account-links')
  assert.equal(links.find(row=>row.id===pending.id).canRevoke,true)
  assert.equal(links.find(row=>row.id===reset.id).canRevoke,false)

  const created=await Promise.all(['Озёра','Степь'].map(name=>call('/organizations','POST',{id:randomUUID(),name,platforms:['vk'],sourceOrg:org})))
  assert.ok(created.every(record=>record.organization.isOwner===false))
  const all=await request('/workspace')
  assert.equal(all.canManageAiCatalog,true)
  assert.ok(created.every(({organization:o})=>all.organizations.find(row=>row.id===o.id)?.isOwner))
  await request(prefix+'/members/'+delegate,'PATCH',{previous:'administrator',role:'editor'})
  await call(prefix+'/members','GET',undefined,403)
  await request('/account/redeem','POST',{token:pending.token,password},410)
  await request('/account/redeem','POST',{token:reset.token,password},410)
  assert.equal((await request(prefix+'/members')).find(p=>p.id===delegate).role,'editor')
  const audit=(await pool.query("SELECT details FROM security_events WHERE resource=$1 AND action='membership.update'",[delegate])).rows
  assert.ok(audit.some(({details})=>details.previousRole==='administrator' && details.role==='editor'))
})

test('список сотрудников показывает владельца и позволяет сохранить изменение роли',async t=>{
  const {org,prefix,request,url,cookie}=await temporaryEditorialApi(t)
  const delegatedLogin='local-admin'
  const {id}=await request(prefix+'/members','POST',{login:delegatedLogin,role:'administrator',password:randomUUID()})
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const ownerPage=await browser.newPage({viewport:{width:390,height:820}})
  await ownerPage.context().addCookies([{name:'session',value:cookie,url}])
  await ownerPage.goto(url+'/#settings/staff/'+org)
  const rolePicker=ownerPage.getByLabel('Роль '+delegatedLogin)
  assert.equal(await rolePicker.inputValue(),'administrator')
  assert.equal(await ownerPage.getByText('Владелец',{exact:true}).count(),1)
  assert.ok(await ownerPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await rolePicker.selectOption('editor')
  await ownerPage.getByRole('button',{name:'Сохранить роль'}).click()
  await ownerPage.getByText('Роль сохранена.',{exact:true}).waitFor()
  assert.equal((await request(prefix+'/members')).find(p=>p.id===id).role,'editor')
  await ownerPage.getByRole('button',{name:'Добавить сотрудника'}).click()
  await ownerPage.getByLabel('Логин сотрудника').fill('invited-from-panel')
  await ownerPage.getByLabel('Роль',{exact:true}).selectOption('administrator')
  await ownerPage.getByRole('button',{name:'Создать ссылку'}).click()
  const invite=ownerPage.getByLabel(/Одноразовая ссылка/)
  assert.match(await invite.inputValue(),/\/#access\/[A-Za-z0-9_-]{43}$/)
  assert.equal((await request(prefix+'/account-links'))[0].role,'administrator')
  await ownerPage.getByRole('button',{name:'Отозвать ссылку'}).click()
  await ownerPage.getByText('Действующих ссылок нет.').waitFor()
})
