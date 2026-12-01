import assert from 'node:assert/strict'
import {registerMaxStatisticsWorker} from '../server/max-statistics.mjs'

export async function verifyMaxStatistics(page,path,pool){
  let worker,cron,calls=0
  const queue='max-placement-statistics'
  const boss={async createQueue(name){assert.equal(name,queue)},async work(name,_options,fn){assert.equal(name,queue);worker=fn},
    async schedule(name,value){assert.equal(name,queue);cron=value}}
  const env={MAX_TARGET_PARKS:'-23456',MAX_TOKEN_PARKS:'fixture'}
  async function transport(endpoint,options){
    calls++
    const url=new URL(endpoint)
    assert.equal(url.origin+url.pathname,'https://platform-api2.max.ru/messages')
    assert.equal(options.method,'GET')
    assert.equal(options.headers.Authorization,'fixture')
    const ids=url.searchParams.get('message_ids').split(',')
    assert.ok(ids.includes('mid.media.1'))
    return Response.json({messages:ids.map(mid=>({recipient:{chat_id:calls===3?-23455:-23456,chat_type:'channel'},body:{mid},
      ...(calls===1?{stat:{views:0}}:{})}))})
  }
  await registerMaxStatisticsWorker(boss,pool,env,transport)
  await worker()
  assert.equal(calls,0)
  env.STATISTICS_MAX_ENABLED_PARKS='true'
  assert.equal(cron,'*/5 * * * *')
  const rows=async()=>(await (await page.request.get(path+'/statistics')).json()).find(r=>r.platform==='max')
  const expire=()=>pool.query("UPDATE placement_stat_polls SET checked_at=now()-interval '2 hours' WHERE material_id=$1 AND channel_id='parks-max'",[path.split('/').pop()])
  await worker()
  await worker()
  assert.equal(calls,1)
  await expire()
  await worker()
  let row=await rows()
  assert.deepEqual(row.history.map(s=>s.metrics.views),[null,0])
  assert.ok(row.history.every(s=>s.metrics.reach===null && s.origin==='api' && s.source==='Макс API'))
  await expire()
  await worker()
  row=await rows()
  assert.equal(row.poll.available,false)
  assert.equal(row.history.length,2)
  await page.getByText('Статистика размещений',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Статистика Макс · версия 1',exact:true})
  await panel.getByText(/Проверка Макс.*Данные получить не удалось/).waitFor()
  await panel.getByText(/Автоматический сбор/).first().waitFor()
  assert.equal(await panel.locator('details[open]').filter({has:page.locator('summary').filter({hasText:'Макс API'})}).getByText('Просмотры',{exact:true}).locator('..').locator('dd').innerText(),'Нет данных')
  await page.getByText('Статистика размещений',{exact:true}).click()
}
