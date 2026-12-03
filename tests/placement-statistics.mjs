import assert from 'node:assert/strict'

export async function verifyPlacementStatistics(page,path,revision,channel){
  await page.getByText('Статистика размещений',{exact:true}).click()
  const panel=page.getByRole('region',{name:'Статистика VK · версия '+revision,exact:true})
  const fields={views:0,reach:null,reactions:4,comments:null,reposts:null}
  const source='Кабинет VK'
  await panel.getByText('Добавить показатели').click()
  await panel.getByLabel('Источник данных').fill(source)
  await panel.getByLabel('Время наблюдения (МСК)').fill('2026-02-04T12:00')
  await panel.getByLabel('Просмотры',{exact:true}).fill('0')
  await panel.getByLabel('Реакции',{exact:true}).fill('4')
  await panel.getByText('Сохранить показатели').click()
  await panel.getByText('Добавить показатели').waitFor()
  const first=panel.locator('details').first()
  assert.equal(await first.locator('dt').filter({hasText:'Просмотры'}).locator('..').locator('dd').innerText(),'0')
  assert.equal(await first.locator('dt').filter({hasText:'Охват'}).locator('..').locator('dd').innerText(),'Нет данных')
  const data={channel,revision,source,observedAt:'2026-02-04T09:00:00.000Z',metrics:fields}
  const submit=extra=>page.request.post(path+'/statistics',{headers:{'x-editor-request':'1'},data:{...data,...extra}})
  assert.equal((await submit({})).status(),200)
  assert.equal((await submit({metrics:{...fields,views:1}})).status(),409)
  assert.equal((await submit({channel:channel.startsWith('parks')?'ministry-vk':'parks-vk'})).status(),403)
  assert.equal((await submit({metrics:{...fields,reposts:-1}})).status(),422)
  assert.equal((await submit({observedAt:'2026-02-05T09:00:00.000Z',metrics:{...fields,views:12}})).status(),200)
  const rows=await (await page.request.get(path+'/statistics')).json()
  const history=rows.find(row=>row.channel_id===channel).history
  assert.deepEqual(history.map(s=>s.metrics.views),[12,0])
  assert.ok(history.every(s=>s.source===source && s.author==='testadmin' && s.metrics.reach===null))
  assert.ok(rows.filter(row=>row.channel_id!==channel).every(row=>row.history.length===0))
  await panel.getByText('Импорт статистики из CSV').click()
  const template=await panel.getByText('Скачать шаблон CSV').getAttribute('href')
  const header=decodeURIComponent(template.slice(template.indexOf(',')+1))
  const observation='2026-02-06 12:00;"Источник; VK";20;;0;;'
  const upload=async lines=>{
    await panel.getByLabel('Файл наблюдений (UTF-8)').setInputFiles({name:'metrics.csv',mimeType:'text/csv',buffer:Buffer.from(header+lines.join('\r\n'))})
    await panel.getByText('Импортировать наблюдения').click()
  }
  await upload([observation,'2026-02-04 12:00;Кабинет VK;999;;4;;'])
  await panel.getByRole('alert').filter({hasText:'Строка 3'}).waitFor()
  const read=async()=>((await (await page.request.get(path+'/statistics')).json()).find(r=>r.channel_id===channel)).history
  assert.equal((await read()).length,2)
  await upload([observation,'2026-02-07 12:00;Кабинет VK;21;0;;;'])
  await panel.getByText('Добавлено 2 · Уже в истории 0').waitFor()
  await panel.getByText('Импортировать наблюдения').click()
  await panel.getByText('Добавлено 0 · Уже в истории 2').waitFor()
  const imported=await read()
  assert.equal(imported.length,4)
  assert.equal(imported[1].source,'Источник; VK')
  assert.deepEqual(imported[1].metrics,{views:20,reach:null,reactions:0,comments:null,reposts:null})
  const denied=await page.request.post(path+'/statistics/import',{headers:{'x-editor-request':'1'},data:{
    channel:channel.startsWith('parks')?'ministry-vk':'parks-vk',revision,csv:header+observation}})
  assert.equal(denied.status(),403)
  await page.getByText('Статистика размещений',{exact:true}).click()
}
export async function verifyStatisticsReport(page,url,organization){
  const panel=page.getByRole('region',{name:'Показатели размещений',exact:true})
  const row=panel.getByLabel('Таблица показателей размещений',{exact:true}).locator('tbody tr')
  await row.getByText('Нет снимка',{exact:true}).waitFor()
  const dates=page.locator('input[type=date]')
  await dates.nth(1).fill('2026-02-05')
  await row.getByText('Кабинет VK',{exact:true}).waitFor()
  assert.equal(await row.locator('td').nth(1).innerText(),'12')
  assert.equal(await row.locator('td').nth(2).innerText(),'Нет данных')
  await panel.getByLabel('Возраст публикации при наблюдении').selectOption('day')
  await row.locator('td').nth(1).filter({hasText:/^0$/}).waitFor()
  const response=page.getByRole('region',{name:'Отклик аудитории по времени публикации'})
  await response.locator('td[title*="00:00 · 4 реакций в среднем"]').waitFor()
  await response.getByText('Показатель доступен для 1 из 1 размещений.').waitFor()
  assert.equal(await response.getByText(/Лучшее время для/).count(),0)
  await page.getByLabel('Площадка',{exact:true}).selectOption('telegram')
  await row.getByText('Нет снимка',{exact:true}).waitFor()
  assert.match(await row.locator('th').innerText(),/Telegram/)
  await response.getByText('Показатель доступен для 0 из 1 размещений.').waitFor()
  const reactionReport=await (await page.request.get(url+'/api/analytics/statistics?start=2026-02-02&end=2026-02-06&organization='+organization+'&platform=vk&view=response')).json()
  assert.deepEqual(reactionReport.cells,[{day:1,hour:0,placements:1,materials:1,measured:1,average:0}])
  const path=url+'/api/analytics/statistics?start=2026-02-02&end=2026-02-05'
  const other=organization==='parks'?'ministry':'parks'
  const empty=await (await page.request.get(path+'&organization='+other)).json()
  assert.deepEqual(empty,{rows:[],hasMore:false})
  const all=await (await page.request.get(path+'&organization='+organization)).json()
  assert.equal(all.rows.length,2)
  assert.equal(all.rows.filter(r=>r.metrics!==null).length,1)
  assert.deepEqual((await (await page.request.get(path+'&organization='+organization+'&page=1')).json()).rows,[])
}
