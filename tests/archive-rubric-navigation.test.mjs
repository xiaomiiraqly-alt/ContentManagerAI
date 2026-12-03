import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {launchTestBrowser} from './test-browser.mjs'

test('Архив открывает задачи напрямую; рубрика добавляется, перемещается в архив и восстанавливается',async()=>{
  const browser=await launchTestBrowser()
  try{
    for(const width of [360,1440]){
      const page=await browser.newPage({viewport:{width,height:890}})
      const errors=[],requests=[]
      page.on('pageerror',e=>errors.push(e.message))
      const org={id:'parks',name:'Тестовый заповедник',role:'admin',revision:1}
      const channel={id:'parks-vk',display_name:'Канал заповедника',org_id:'parks',platform:'vk'}
      const rubrics=[{id:'first',org_id:'parks',state:'active',revision:1,name:'Новости',signature:'Редакция',details:{interval:'2'}}]
      const item={id:'archive-row',external_id:'12',platform:'vk',original_text:'Следы на снегу\nДневник наблюдений',published_at:'2026-12-01T09:00:00Z'}
      await page.route('https://planner.test/**',async route=>{
        const {pathname,searchParams}=new URL(route.request().url())
        if(!pathname.startsWith('/api/'))return route.fulfill({path:fileURLToPath(new URL('../dist'+(pathname==='/'?'/index.html':pathname),import.meta.url))})
        const method=route.request().method()
        requests.push(method+' '+pathname)
        let result=[]
        if(pathname==='/api/setup')result={required:false}
        if(pathname==='/api/workspace')result={user:{id:'owner'},organizations:[org],channels:[channel],templates:[],rubrics}
        if(pathname.endsWith('/archive'))result=searchParams.get('q')==='нет'?[]:[item]
        if(pathname.endsWith('/archive-profile/parks-vk'))result={sample:0,groups:[]}
        if(method==='POST' && pathname.endsWith('/rubrics')){
          const {name,signature,source}=route.request().postDataJSON()
          result={id:'second',state:'active',org_id:'parks',revision:1,name,signature,details:rubrics.find(r=>r.name===source)?.details||{}}
          rubrics.push(result)
        }
        if(method==='PATCH' && pathname.endsWith('/rubrics/second')){
          const body=route.request().postDataJSON(),row=rubrics[1]
          assert.equal(body.revision,row.revision)
          Object.assign(row,{...body,revision:row.revision+1});result=row
        }
        return route.fulfill({json:result})
      })
      const btn=name=>page.getByRole('button',{name,exact:true})
      await page.goto('https://planner.test/#settings/archives/parks')
      await page.getByRole('button',{name:/Следы на снегу/}).click()
      await page.getByRole('heading',{name:'Следы на снегу'}).waitFor()
      await btn('В черновик').click()
      await page.getByLabel('Новая дата публикации').waitFor()
      await btn('К найденным публикациям').click()
      await page.getByLabel('Найти в архиве').fill('нет')
      await btn('Найти').click()
      await page.getByText('Совпадений в архиве нет.').waitFor()
      await btn('Импорт').click()
      await page.getByLabel('Файл архива',{exact:true}).waitFor()
      await btn('Анализ').click()
      await btn('Проанализировать последние 100 публикаций').click()
      await page.getByText('В архиве этого канала пока нет публикаций для анализа.').waitFor()
      await btn('Сопоставить архивы площадок').click()
      await page.getByText('Публикации пока не импортированы.').waitFor()
      assert.equal(await page.locator('main details details:visible').count(),0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await page.goto('https://planner.test/#settings/rubrics/parks')
      assert.equal(await btn('Новости').getAttribute('aria-expanded'),'false')
      await btn('Добавить рубрику').click()
      await page.getByLabel('Название новой рубрики').fill('Зимний маршрут')
      await btn('Создать рубрику').click()
      await page.getByText('Рубрика добавлена.').waitFor()
      await btn('Редактировать').click()
      await page.getByLabel('Подпись рубрики',{exact:true}).fill('Инспекторы заповедника')
      await btn('Сохранить изменения').click()
      await page.getByText('Инспекторы заповедника',{exact:true}).waitFor()
      await btn('Удалить рубрику').click()
      await btn('Отмена').click()
      assert.equal((await btn('Зимний маршрут').getAttribute('aria-expanded')),'true')
      await btn('Удалить рубрику').click()
      await btn('Переместить в архив').click()
      await page.getByText('Рубрика перемещена в архив.').waitFor()
      assert.equal(await btn('Зимний маршрут').count(),0)
      await page.getByRole('button',{name:/^Архив 1$/}).click()
      await btn('Зимний маршрут').click()
      await btn('Восстановить рубрику').click()
      await page.getByText('Рубрика восстановлена.').waitFor()
      await page.getByRole('button',{name:/^Действующие 2$/}).click()
      await page.getByLabel('Найти рубрику').fill('маршрут')
      await btn('Зимний маршрут').click()
      await page.getByText('Инспекторы заповедника',{exact:true}).waitFor()
      assert.equal(await btn('Новости').count(),0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.deepEqual(errors,[])
      assert.equal(requests.filter(path=>path.endsWith('/archive-practice')).length,1)
      await page.close()
    }
  }finally{await browser.close()}
})
