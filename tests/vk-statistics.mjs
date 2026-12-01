import assert from 'node:assert/strict'
import {registerVkStatisticsWorker} from '../server/vk-statistics.mjs'

export async function verifyVkStatistics(page,path,pool){
  let worker,cron,calls=0
  const queue='vk-placement-statistics'
  const boss={async createQueue(name){assert.equal(name,queue)},async work(name,_options,fn){assert.equal(name,queue);worker=fn},
    async schedule(name,value){assert.equal(name,queue);cron=value}}
  const env={VK_TARGET_PARKS:'23457',VK_TOKEN_PARKS:'fixture'}
  async function transport(endpoint,{body}){
    calls++
    assert.equal(endpoint,'https://api.vk.com/method/wall.getById')
    assert.ok(body.get('posts').split(',').includes('-23457_71'))
    if(calls===2)throw new Error('test timeout')
    return Response.json({response:{items:[{owner_id:-23457,id:71,views:{count:0},comments:{count:4},likes:{count:2}}]}})
  }
  await registerVkStatisticsWorker(boss,pool,env,transport)
  assert.equal(worker,undefined)
  await registerVkStatisticsWorker(boss,pool,{...env,STATISTICS_VK_ENABLED_PARKS:'true'},transport)
  assert.equal(cron,'*/5 * * * *')
  await worker()
  await worker()
  assert.equal(calls,1)
  await pool.query("UPDATE placement_stat_polls SET checked_at=now()-interval '2 hours' WHERE material_id=$1",[path.split('/').pop()])
  await worker()
  assert.equal(calls,2)
  const rows=await (await page.request.get(path+'/statistics')).json()
  const vk=rows.find(row=>row.platform==='vk')
  assert.equal(vk.poll.available,false)
  assert.equal(vk.history.length,1)
  assert.equal(vk.history[0].origin,'api')
  assert.equal(vk.history[0].author,null)
  assert.deepEqual(vk.history[0].metrics,{views:0,comments:4,reach:null,reactions:2,reposts:null})
  await page.getByText('Статистика размещений',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Статистика VK · версия 1',exact:true})
  await panel.getByText(/Данные получить не удалось/).waitFor()
  await panel.getByText(/Автоматический сбор/).waitFor()
  assert.equal(await panel.locator('dt').filter({hasText:'Просмотры'}).locator('..').locator('dd').innerText(),'0')
  await page.getByText('Статистика размещений',{exact:true}).click()
}
