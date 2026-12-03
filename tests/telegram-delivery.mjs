import {openPublication} from './editor-sections.mjs'
import {verifyTelegramEdits} from './telegram-edits.mjs'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {deliverText} from '../server/text-delivery.mjs'

export async function verifyTelegram(page,url,secret){
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port:55439,user:'postgres',database:'postgres',password:secret}),db=drizzle(pool)
  const headers={'x-editor-request':'1'}
  const config={channel:'parks-telegram',target:'-100111',token:'test'}
  async function create(title,platforms=['telegram']){
    const id=randomUUID(),path=url+'/api/posts/'+id
    assert.equal((await page.request.put(path,{headers,data:{title,organization:'parks',platforms,status:'review',date:'',body:'Текст',versions:{telegram:'🌿 **Версия** канала',max:'**Версия Макс** <ООПТ>',vk:'**Запись** сообщества'}}})).status(),200)
    assert.equal((await page.request.post(path+'/workflow',{headers,data:{kind:'approve',revision:1}})).status(),200)
    assert.equal((await page.request.post(path+'/deliveries',{headers,data:{channel:config.channel,revision:1}})).status(),200)
    return path
  }
  try{
    await pool.query('UPDATE channels SET external_id=$1 WHERE id=$2',[config.target,config.channel])
    const path=await create('Доставка по ответу Telegram')
    let calls=0
    const accepted=async(endpoint,options)=>{
      calls++
      assert.equal(endpoint,'https://api.telegram.org/bottest/sendMessage')
      assert.deepEqual(JSON.parse(options.body),{chat_id:config.target,text:'🌿 Версия канала',entities:[{type:'bold',offset:3,length:6}]})
      return Response.json({ok:true,result:{message_id:123,date:1800000000,chat:{id:-100111}}})
    }
    await deliverText(db,'telegram',config,accepted)
    assert.equal(calls,0)
    await pool.query('UPDATE delivery_control SET paused=false')
    await deliverText(db,'telegram',config,accepted)
    const [sent]=await (await page.request.get(path+'/deliveries')).json()
    assert.equal(sent.state,'sent')
    assert.equal(sent.external_id,'123')
    assert.equal(Date.parse(sent.posted_at),1800000000000)
    await verifyTelegramEdits(page,url,path,db,pool)
    const maxConfig={channel:'parks-max',target:'-23456',token:'test-max'}
    await pool.query('UPDATE channels SET external_id=$1 WHERE id=$2',[maxConfig.target,maxConfig.channel])
    const pending=await create('Сверка Telegram',['telegram','max','vk'])
    assert.equal((await page.request.post(pending+'/deliveries',{headers,data:{channel:maxConfig.channel,revision:1}})).status(),200)
    const timeout=async()=>{calls++;throw new Error('test timeout')}
    await deliverText(db,'telegram',config,timeout)
    await deliverText(db,'telegram',config,timeout)
    assert.equal(calls,2)
    const result=await deliverText(db,'max',maxConfig,async(endpoint,options)=>{
      assert.equal(endpoint,'https://platform-api2.max.ru/messages?chat_id=-23456')
      assert.equal(options.headers.Authorization,'test-max')
      assert.deepEqual(JSON.parse(options.body),{text:'<b>Версия Макс</b> &lt;ООПТ&gt;',format:'html'})
      return Response.json({message:{recipient:{chat_id:-23456,chat_type:'channel'},body:{mid:'mid.test'},timestamp:1796100000000}})
    })
    assert.equal(result.state,'sent')
    const vk={channel:'parks-vk',target:'23457',token:'test-vk'}
    await pool.query('UPDATE channels SET external_id=$1 WHERE id=$2',[vk.target,vk.channel])
    const queued=await page.request.post(pending+'/deliveries',{headers,data:{channel:vk.channel,revision:1}})
    assert.equal(queued.status(),200)
    const {id:guid}=await queued.json()
    const vkResult=await deliverText(db,'vk',vk,async(endpoint,options)=>{
      const params=Object.fromEntries(options.body)
      assert.equal(params.access_token,'test-vk')
      if(endpoint.endsWith('/wall.post')){
        assert.equal(params.owner_id,'-23457')
        assert.equal(params.guid,guid)
        assert.equal(params.message,'Запись сообщества')
        return Response.json({response:{post_id:71}})
      }
      assert.equal(endpoint,'https://api.vk.com/method/wall.getById')
      assert.equal(params.posts,'-23457_71')
      return Response.json({response:{items:[{owner_id:-23457,id:71,date:1796100001}]}})
    })
    assert.deepEqual(vkResult,{state:'sent',id:'-23457_71',at:new Date(1796100001000).toISOString()})
    const records=await (await page.request.get(pending+'/deliveries')).json()
    assert.equal(records.find(job=>job.channel_id===maxConfig.channel).external_id,'mid.test')
    assert.equal(Date.parse(records.find(job=>job.channel_id===maxConfig.channel).posted_at),1796100000000)
    const partial=(await (await page.request.get(url+'/api/posts')).json()).find(p=>pending.endsWith(p.id))
    assert.equal(partial.status,'ready')
    assert.deepEqual(partial.placed,[maxConfig.channel,vk.channel])
    assert.equal((await page.request.post(pending+'/deliveries',{headers,data:{channel:config.channel,revision:1}})).status(),409)
    await openPublication(page,url,'Сверка Telegram')
    await page.getByText('Очередь доставки',{exact:true}).click()
    await page.getByText('· ID -23457_71',{exact:true}).waitFor()
    assert.equal(await page.getByRole('link',{name:'Открыть запись VK'}).getAttribute('href'),'https://vk.com/wall-23457_71')
    await page.getByText('· ID mid.test',{exact:true}).waitFor()
    await page.getByText('Записать результат сверки',{exact:true}).click()
    await page.getByLabel('Результат сверки',{exact:true}).selectOption('published')
    await page.getByLabel('ID сообщения',{exact:true}).fill('456')
    await page.getByLabel('Время размещения (МСК)').fill('2026-12-01T10:00')
    await page.getByLabel('Комментарий к сверке').fill('Найдено редактором в тестовом канале')
    await page.getByText('Сохранить результат сверки',{exact:true}).click()
    await page.getByText('· ID 456',{exact:true}).waitFor()
    await page.getByText('Правки опубликованного текста',{exact:true}).click()
    const edits=page.getByRole('region',{name:'VK · версия 1',exact:true})
    await edits.getByText('Предложить правку').click()
    assert.equal(await edits.getByLabel('Новая редакция текста').inputValue(),'**Запись** сообщества')
    await edits.getByLabel('Новая редакция текста').fill('Уточнённая запись')
    await edits.getByText('Создать ручное задание').click()
    await edits.getByText('Уточнённая запись',{exact:true}).waitFor()
    const editPath=pending+'/placement-edits'
    const stale=await page.request.post(editPath,{headers,data:{channel:'parks-vk',revision:1,edition:0,body:'Устаревшая редакция'}})
    assert.equal(stale.status(),409)
    const wrong=await page.request.post(editPath,{headers,data:{channel:'ministry-vk',revision:1,edition:0,body:'Другой канал'}})
    assert.equal(wrong.status(),409)
    await edits.getByText('Подтвердить изменение в канале').click()
    await edits.getByText('Предложить правку').waitFor()
    const history=await (await page.request.get(editPath)).json()
    const vkEdit=history.find(row=>row.platform==='vk')
    assert.equal(vkEdit.original,'**Запись** сообщества')
    assert.ok(vkEdit.edits[0].confirmedAt)
    assert.equal(vkEdit.edits[0].body,'Уточнённая запись')
    assert.ok(history.filter(row=>row.platform!=='vk').every(row=>!row.edits.length))
    const concurrent=await Promise.all(['Редакция А','Редакция Б'].map(body=>page.request.post(editPath,
      {headers,data:{channel:'parks-max',revision:1,edition:0,body}})))
    assert.deepEqual(concurrent.map(response=>response.status()).sort(),[200,409])
    const membership=(await pool.query("SELECT user_id,role FROM memberships JOIN users ON users.id=user_id WHERE login='testadmin' AND org_id='parks'")).rows[0]
    try{
      await pool.query("UPDATE memberships SET role='editor' WHERE user_id=$1 AND org_id='parks'",[membership.user_id])
      const denied=await page.request.post(editPath+'/confirm',{headers,data:{channel:'parks-max',revision:1,edition:1}})
      assert.equal(denied.status(),403)
      await pool.query("DELETE FROM memberships WHERE user_id=$1 AND org_id='parks'",[membership.user_id])
      assert.equal((await page.request.get(editPath)).status(),403)
    }finally{
      await pool.query("INSERT INTO memberships(user_id,org_id,role) VALUES($1,'parks',$2) ON CONFLICT(user_id,org_id) DO UPDATE SET role=excluded.role",[membership.user_id,membership.role])
    }
    const metrics=await (await page.request.get(url+'/api/analytics/placements?start=2026-12-01&end=2026-12-01&organization=parks')).json()
    assert.ok(metrics.some(row=>row.platform==='telegram' && row.hour===10 && row.count>0))
    // Put the three receipts in a dedicated reporting period in this isolated database.
    await pool.query("UPDATE channel_deliveries SET posted_at='2025-01-03T08:00:00Z' WHERE material_id=$1 AND state='sent'",[pending.split('/').pop()])
    const reportPath=url+'/api/analytics/placements?view=report&start=2025-01-03&end=2025-01-03'
    const report=await (await page.request.get(reportPath+'&organization=parks')).json()
    assert.deepEqual([report.materials,report.revisions,report.placements],[1,1,3])
    const other=await (await page.request.get(reportPath+'&organization=ministry')).json()
    assert.deepEqual(other,{cells:[],materials:0,revisions:0,placements:0})
    await page.goto(url+'/#analytics')
    const dates=page.locator('input[type=date]')
    await dates.nth(0).fill('2025-01-03')
    await dates.nth(1).fill('2025-01-03')
    const totals=page.locator('.placement-counts dd')
    await totals.nth(2).filter({hasText:/^3$/}).waitFor()
    assert.deepEqual(await totals.allTextContents(),['1','1','3'])
    await page.getByText(/Для вывода о частоте нужны минимум/).waitFor()
    assert.equal(await page.getByText('Чаще всего публиковали',{exact:true}).count(),0)
    await page.getByLabel('Площадка',{exact:true}).selectOption('vk')
    await totals.nth(2).filter({hasText:/^1$/}).waitFor()
    assert.deepEqual(await totals.allTextContents(),['1','1','1'])
    const posts=await (await page.request.get(url+'/api/posts')).json()
    const interrupted=await create('Остановленный обработчик')
    const orphan=(await (await page.request.get(interrupted+'/deliveries')).json())[0]
    await pool.query("UPDATE channel_deliveries SET state='sending',started_at=now()-interval '3 minutes' WHERE id=$1",[orphan.id])
    assert.equal((await (await page.request.get(interrupted+'/deliveries')).json())[0].state,'unknown')
    assert.equal((await page.request.post(interrupted+'/deliveries',{headers,data:{channel:config.channel,revision:1}})).status(),409)
    const resolved=await page.request.post(interrupted+'/deliveries/'+orphan.id+'/reconcile',{
      headers,data:{outcome:'absent',note:'Сверено в тестовом канале'}})
    assert.equal(resolved.status(),200)
    assert.equal((await resolved.json()).state,'failed')
    for(const checked of [pending,path])assert.equal(posts.find(p=>checked.endsWith(p.id)).status,'published')
  }finally{await closePool()}
}
