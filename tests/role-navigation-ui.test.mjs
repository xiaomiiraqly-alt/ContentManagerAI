import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'

test('владелец выдаёт роль в панели, администратор получает рабочие разделы своей организации',async t=>{
  const {actor,url,pool,cookie}=await temporaryEditorialApi(t)
  await pool.query("INSERT INTO memberships(user_id,org_id,role) SELECT $1,id,'admin' FROM organizations ON CONFLICT DO NOTHING",[actor])
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const owner=await browser.newPage({viewport:{width:1280,height:900}})
  await owner.context().addCookies([{name:'session',value:cookie,url}])
  await owner.goto(url+'/#settings')
  await expect(owner.locator('a[href="#settings/connections"]')).toBeVisible()
  await owner.goto(url+'/#settings/staff/parks')
  await owner.getByRole('button',{name:'Добавить сотрудника'}).click()
  const form=owner.locator('.staff-form')
  const password=randomUUID()
  await form.getByLabel('Учётная запись').selectOption('new')
  await form.getByLabel('Логин сотрудника').fill('administrator-test')
  await form.getByLabel('Пароль сотрудника').fill(password)
  await form.getByLabel('Роль',{exact:true}).selectOption('administrator')
  await form.getByRole('button',{name:'Создать учётную запись'}).click()
  const row=owner.getByRole('listitem').filter({has:owner.getByText('administrator-test',{exact:true})})
  await expect(row.locator('small').first()).toHaveText('Администратор')

  const admin=await browser.newPage({viewport:{width:390,height:844}})
  const login=await admin.request.post(url+'/api/session',{headers:{'x-editor-request':'1'},data:{login:'administrator-test',password}})
  assert.equal(login.status(),200)
  const workspace=await (await admin.request.get(url+'/api/workspace')).json()
  assert.equal(workspace.isWorkspaceOwner,false)
  assert.equal(workspace.organizations.length,1)
  assert.equal(workspace.organizations[0].isOwner,false)
  assert.equal(Object.hasOwn(workspace.organizations[0],'ai_token_limit'),false)
  assert.equal(Object.hasOwn(workspace.organizations[0],'budget_revision'),false)
  const reads=[]
  admin.on('request',req=>{const path=new URL(req.url()).pathname;if(path.startsWith('/api/'))reads.push(path)})
  await admin.goto(url+'/#settings')
  await expect(admin.locator('a[href="#settings/staff"]')).toBeVisible()
  await expect(admin.locator('a[href="#settings/rubrics"]')).toBeVisible()
  await expect(admin.getByRole('heading',{name:'Настройки владельца'})).toHaveCount(0)
  await admin.locator('a[href="#settings/staff"]').click()
  await expect(admin.getByRole('button',{name:'Добавить сотрудника'})).toBeVisible()
  await admin.getByRole('button',{name:'Добавить сотрудника'}).click()
  assert.deepEqual(await admin.locator('.staff-form select[name=role] option').evaluateAll(rows=>rows.map(r=>r.value)),['editor','approver'])
  for(const page of ['#settings/connections','#settings/ai/parks','#intake/telegram','#jobs/automation']){
    await admin.goto(url+'/'+page)
    await expect(admin.getByRole('main').getByRole('status').first()).toBeVisible()
  }
  assert.ok(!reads.some(path=>/\/connections(?:\/|$)|\/intake-bot-settings|\/ai-channel-routes|\/jobs\/center/.test(path)),reads.join('\n'))
  await admin.goto(url+'/#sections')
  await expect(admin.locator('main a[href="#settings/staff"]')).toBeVisible()
  assert.equal(await admin.locator('main a[href="#settings/connections"], main a[href="#settings/ai"]').count(),0)
  assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
})
