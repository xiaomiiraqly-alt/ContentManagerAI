import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {channelConnections} from '../server/channel-connections.mjs'
import {registerDeliveryWorkers} from '../server/text-delivery.mjs'

test('владелец подключает и отключает канал из панели, обработчик перечитывает ключ',async t=>{
  const {actor,url,pool,cookie,request,root}=await temporaryEditorialApi(t)
  await pool.query("INSERT INTO memberships(user_id,org_id,role) SELECT $1,id,'admin' FROM organizations ON CONFLICT DO NOTHING",[actor])
  await pool.query("UPDATE channels SET external_id='-100999991' WHERE id='parks-telegram'")
  const env={FILE_ROOT:root,DELIVERY_TELEGRAM_ENABLED:'true',TELEGRAM_TOKEN_PARKS:'previous',TELEGRAM_TARGET_PARKS:'-10055',
    VK_TOKEN_PARKS:'unused',VK_TARGET_PARKS:'333'}
  const active=new Set()
  const boss={createQueue:async()=>{},work:async queue=>{active.add(queue)},schedule:async()=>{},
    getWipData:()=>[...active].map(name=>({name}))}
  const updatePresence=await registerDeliveryWorkers(boss,pool,env),workerId=randomUUID()
  assert.deepEqual([...active],['telegram-delivery'])
  async function reported(){
    await updatePresence(workerId)
    return (await pool.query('SELECT connections FROM delivery_worker_presence WHERE worker_id=$1',[workerId])).rows[0].connections
  }
  assert.deepEqual(await reported(),[{channel:'parks-telegram',target:'-10055'}])
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.context().addCookies([{name:'session',value:cookie,url}])
  await page.goto(url+'/#settings/connections/channels')
  await page.getByRole('combobox',{name:'Канал',exact:true}).selectOption('parks-telegram')
  const key='123456:'+randomUUID().replaceAll('-',''),rotated='9876:'+randomUUID().replaceAll('-','')
  await page.getByLabel('Ключ API',{exact:true}).fill(key)
  await page.getByRole('button',{name:'Сохранить ключ',exact:true}).click()
  await expect(page.getByRole('status').filter({hasText:'Ключ сохранён.'})).toBeVisible()
  const workers=()=>channelConnections(pool,'telegram',env,'delivery')
  const current=(await workers()).find(c=>c.channel==='parks-telegram')
  assert.equal(current.token,key);assert.equal(current.target,'-100999991')
  const expected=[{channel:'parks-telegram',target:current.target}]
  assert.deepEqual(await reported(),expected)
  const deliveryState=async()=>(await request('/organizations/parks/delivery-connections')).find(row=>row.id==='parks-telegram').state
  assert.equal(await deliveryState(),'configured')
  const list=await request('/connections/publication-channels')
  assert.equal(list.find(c=>c.id==='parks-telegram').matched,true)
  assert.ok(!JSON.stringify(list).includes(key))
  const files=await readdir(join(root,'.publication-keys'))
  assert.equal(files.length,1)
  assert.ok(!(await readFile(join(root,'.publication-keys',files[0]),'utf8')).includes(key))
  const path='/connections/publication-channels/parks-telegram'
  await request(path,'PUT',{revision:0,target:current.target,token:rotated},409)
  await request(path,'PUT',{revision:1,target:current.target,token:rotated})
  assert.equal(current.authorized(),false)
  assert.equal((await workers()).find(c=>c.channel==='parks-telegram').token,rotated)
  assert.deepEqual(await reported(),expected)
  active.delete('telegram-delivery')
  assert.deepEqual(await reported(),[])
  active.add('telegram-delivery')
  assert.deepEqual(await reported(),expected)
  await request(path,'DELETE',{revision:2})
  assert.ok(!(await workers()).some(c=>c.channel==='parks-telegram'))
  assert.deepEqual(await reported(),[])
  assert.equal(await deliveryState(),'manual')
  await pool.query('UPDATE memberships SET delegated_admin=true WHERE user_id=$1',[actor])
  await request('/connections/publication-channels','GET',undefined,403)
  await request(path,'PUT',{revision:3,target:current.target,token:key},403)
})
