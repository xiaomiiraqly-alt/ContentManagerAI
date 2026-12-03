import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

export async function verifySeriesWeek(page,url) {
  const org='parks', from='2028-03-06', to='2028-03-12'
  const headers={'x-editor-request':'1'}
  const root=url+'/api/organizations/'+org
  const get=async path=>{
    const response=await page.request.get(url+'/api/'+path)
    assert.equal(response.status(),200)
    return response.json()
  }
  async function write(method,path,data){
    const response=await page.request.fetch(path,{method,headers,data})
    assert.equal(response.status(),200,await response.text())
    return response.json()
  }
  const scope='Выдача V28'
  await write('PUT',root+'/template',{platform:'telegram',scope,tag:'#Серия',layout:'{тег} **{заголовок}**\n{текст}',revision:0})
  const rule=(await get('weekly-series')).find(rule=>rule.org_id===org && rule.title==='Экогороскоп на выходные')
  await write('PUT',root+'/weekly-series/'+rule.id,{...rule,template_scopes:{telegram:scope},body_template:'Выпуск {дата}'})
  const locked=randomUUID()
  await write('PUT',url+'/api/posts/'+locked,{organization:org,title:'Закреплённая карточка V28',body:'Ручной текст',platforms:['telegram'],date:'2028-03-07',status:'draft',planningLocked:true})
  await write('POST',root+'/planning-reserves',{day:'2028-03-09',platform:'telegram'})
  await write('PUT',root+'/weekly-series/'+randomUUID(),{title:'Невыбранная серия V28',tag:'Новости',platform:'vk',weekday:5,enabled:true,revision:0})
  await page.goto(url)
  await page.locator('.plan-links').getByRole('link',{name:'Регулярные публикации',exact:true}).click()
  await page.getByLabel('Организация серии').selectOption(org)
  await page.getByText('Выбрать период планирования').click()
  await page.getByLabel('Начало периода планирования').fill(from)
  await page.getByLabel('Конец периода планирования').fill(to)
  await page.getByRole('button',{name:'Показать период'}).click()
  const preview=()=>get('weekly-series/preview?'+new URLSearchParams({org,from,to}))
  const offers=await preview()
  assert.ok(!offers.some(row=>['2028-03-07','2028-03-09'].includes(row.date)))
  const friday=offers.find(row=>row.title==='Экогороскоп на выходные' && row.date==='2028-03-10')
  assert.ok(friday)
  const other=page.getByRole('checkbox',{name:/2028-03-10.*Невыбранная серия V28/})
  assert.equal(await other.isChecked(),false)
  await page.getByRole('checkbox',{name:/2028-03-10.*Экогороскоп на выходные/}).check()
  await page.getByRole('button',{name:'Добавить выбранные черновики (1)'}).click()
  await page.getByText('Добавлено черновиков: 1',{exact:true}).waitFor()
  assert.equal((await write('POST',root+'/weekly-series/apply',[friday])).created,0)
  await page.reload()
  await page.getByRole('link',{name:'К календарю'}).click()
  await page.getByRole('heading',{name:'Контент-план'}).waitFor()
  const posts=(await get('posts')).filter(post=>post.organization===org && post.date>=from && post.date<=to)
  assert.deepEqual(posts.map(post=>post.title).sort(),['Закреплённая карточка V28',friday.title].sort())
  assert.equal(posts.find(post=>post.id===locked).revision,1)
  assert.equal(posts.find(post=>post.id===locked).body,'Ручной текст')
  assert.equal(posts.find(post=>post.title===friday.title).date,friday.date)
  assert.deepEqual((await preview()).map(row=>row.title),['Невыбранная серия V28'])
  await page.getByLabel('Перейти к дате').fill(friday.date)
  await page.getByRole('button',{name:'Открыть пост «'+friday.title+'»'}).click()
  await page.getByRole('navigation',{name:'Разделы редактора'}).getByRole('button',{name:'Публикация',exact:true}).click()
  const rendered=page.locator('.network-copy')
  assert.equal(await rendered.locator('strong').innerText(),friday.title)
  assert.ok((await rendered.innerText()).startsWith('#Серия '+friday.title))
  await page.getByRole('button',{name:'Закрыть редактор'}).click()
  await page.locator('.post-editor').waitFor({state:'hidden'})
}
