import test from 'node:test'
import assert from 'node:assert/strict'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {nextObservance} from '../src/ecology-catalog.js'

test('событие справочника попадает в ближайший календарный год',()=>{
  assert.equal(nextObservance('12-05','2026-12-05'),'2026-12-05')
  assert.equal(nextObservance('02-02','2026-12-31'),'2027-02-02')
})

test('из пустого календаря можно запланировать дату, открыть черновик и собрать его текст по шаблону',async t=>{
  const {url,cookie,request}=await temporaryEditorialApi(t)
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:844}})
  await page.context().addCookies([{url,name:'session',value:cookie}])
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url+'/#calendar/ecology')
  const soil=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Всемирный день почв'})})
  await expect(soil.getByRole('link',{name:'Источник даты'})).toBeVisible()
  const day=await soil.locator('time').getAttribute('datetime')
  await soil.getByRole('button',{name:'Запланировать'}).click()
  await expect(page.getByLabel('Дата события',{exact:true})).toHaveValue(day)
  await page.getByRole('button',{name:'Сохранить дату'}).click()
  await expect(soil.getByRole('button',{name:'Создать черновик'})).toBeVisible()
  assert.equal((await request('/ecology-dates')).length,1)
  await page.reload()
  await expect(page.getByRole('heading',{name:'Всемирный день почв'})).toHaveCount(1)
  await soil.getByRole('button',{name:'Создать черновик'}).click()
  await expect(page.getByLabel('Заголовок',{exact:true})).toHaveValue('Всемирный день почв')
  const text=page.getByLabel('Текст поста',{exact:true})
  await text.fill('Сохранить исходный текст.')
  await page.getByText('Написать текст по шаблону',{exact:true}).click()
  const outline=page.locator('.editor-outline')
  await outline.getByLabel('Шаблон текста').selectOption({label:'Поздравление'})
  await outline.getByLabel('Повод',{exact:true}).fill('Сегодня отмечаем Всемирный день почв.')
  const insert=outline.getByRole('button',{name:'Вставить в пост'})
  await outline.getByLabel('Проверять наличие всех разделов').check()
  await expect(insert).toBeDisabled()
  await outline.getByLabel('Проверять наличие всех разделов').uncheck()
  await insert.click()
  await outline.getByRole('button',{name:'Оставить прежний текст'}).click()
  await expect(text).toHaveValue('Сохранить исходный текст.')
  await insert.click()
  await outline.getByRole('button',{name:'Заменить общий текст'}).click()
  await expect(text).toHaveValue('Повод\nСегодня отмечаем Всемирный день почв.')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  assert.deepEqual(errors,[])
})
