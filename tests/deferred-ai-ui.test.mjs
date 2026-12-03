import {editorStep,editorTools} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID, createHash} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {expect} from '@playwright/test'
import {launchTestBrowser} from './test-browser.mjs'

async function localPort() {
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  return port
}

test('Администратор задаёт модель, редактор отменяет отложенный запрос и читает ответ без замены текста',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'editor-ai-ui-')),password=randomUUID()
  const port=await localPort()
  const pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:true,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const httpPort=await localPort(),url='http://127.0.0.1:'+httpPort
  const server=spawn(process.execPath,['server/app.ts'],{windowsHide:true,stdio:['ignore','ignore','pipe'],env:{...process.env,
    DATABASE_URL:'postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres',HOST:'127.0.0.1',PORT:String(httpPort),
    FILE_ROOT:join(dir,'files'),BOOTSTRAP_KEY:randomUUID(),COOKIE_SECURE:'false'}})
  let log=''
  server.stderr.on('data',chunk=>{log=(log+chunk.toString()).slice(-4000)})
  t.after(async()=>{
    if(server.exitCode===null && server.signalCode===null){const exited=once(server,'exit');server.kill();await exited}
    await closePool();await pg.stop()
    await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200})
  })
  let ready=false
  for(let i=0;i<120 && !ready && server.exitCode===null;i++){
    try{ready=(await fetch(url+'/api/health')).ok}catch{}
    if(!ready)await delay(150)
  }
  assert.ok(ready,log.replaceAll(password,'***'))
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  async function login(role) {
    const id=randomUUID(),token=randomUUID()
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query("INSERT INTO memberships VALUES($1,'parks',$2)",[id,role])
    await pool.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),id])
    const context=await browser.newContext()
    await context.addCookies([{name:'session',value:token,url,httpOnly:true,sameSite:'Lax'}])
    const page=await context.newPage()
    page.setDefaultTimeout(9000)
    if(role==='admin'){
      const scoped=await (await page.request.get(url+'/api/workspace')).json()
      assert.deepEqual(scoped.organizations.map(org=>[org.id,org.role]),[['parks','admin']])
      assert.equal(scoped.canManageAiCatalog,false)
      assert.equal((await page.request.get(url+'/api/ai/providers')).status(),403)
      await page.goto(url+'/#settings')
      await expect(page.getByRole('heading',{name:'Настройки',exact:true})).toBeVisible()
      assert.equal(await page.getByRole('link',{name:'Общий каталог моделей ИИ'}).count(),0)
      await pool.query("INSERT INTO memberships VALUES($1,'ministry','admin')",[id])
      assert.equal((await (await page.request.get(url+'/api/workspace')).json()).canManageAiCatalog,true)
      await page.reload()
    }
    return page
  }

  const admin=await login('admin')
  await admin.goto(url+'/#settings')
  await admin.getByRole('link',{name:'Общий каталог моделей ИИ'}).click()
  await admin.getByRole('button',{name:'Добавить поставщика'}).click()
  const provider=admin.getByRole('group',{name:'Новый поставщик'})
  await provider.getByLabel('Название',{exact:true}).fill('Тестовый локальный ИИ')
  await provider.getByLabel('Тип подключения').selectOption('ollama')
  await provider.getByLabel('Адрес API').fill('http://127.0.0.1:1/v1')
  await provider.getByLabel('Место обработки').selectOption('local')
  await provider.getByLabel('Включить поставщика').check()
  await provider.getByLabel('Бесплатное использование поставщика подтверждено').check()
  await provider.getByLabel('Лимит запросов за окно').fill('0')
  await provider.getByRole('button',{name:'Добавить операцию и модель'}).click()
  await provider.getByLabel('Код операции').fill('generate')
  await provider.getByLabel('Модель',{exact:true}).fill('test-local')
  await provider.getByLabel('Бесплатная модель подтверждена').check()
  await provider.getByRole('button',{name:'Сохранить поставщика'}).click()
  await expect(admin.getByText('Настройки поставщика сохранены.')).toBeVisible()
  const settings=await admin.request.get(url+'/api/ai/providers')
  assert.equal(settings.status(),200)
  const [saved]=(await settings.json()).providers
  assert.ok(saved.local && saved.enabled && saved.freeConfirmed)
  assert.equal(saved.used,0)
  assert.equal(saved.routes[0].model,'test-local')
  assert.equal(saved.routes[0].allowExternal,false)

  const editor=await login('editor')
  let listRequests=0
  editor.on('request',request=>{
    if(request.url()===url+'/api/organizations/parks/deferred-ai' && request.method()==='GET')listRequests++
  })
  await editor.goto(url)
  await editor.getByRole('button',{name:'Новый пост',exact:true}).click()
  const dialog=editor.locator('.post-editor'), title='Проверка очереди', text='Ручная редакция материала'
  await dialog.getByLabel('Заголовок',{exact:true}).fill(title)
  await editorStep(editor,'Планирование')
  await dialog.getByRole('combobox',{name:/^Рубрика/}).first().selectOption('Новости')
  await editorTools(editor)
  await dialog.getByLabel('Текст поста',{exact:true}).fill(text)
  async function enqueue() {
    const pending=editor.waitForResponse(response=>response.url()===url+'/api/editor-ai' && response.request().method()==='POST')
    await dialog.getByRole('button',{name:'Сгенерировать',exact:true}).click()
    const response=await pending
    assert.equal(response.status(),202,await response.text())
    assert.notEqual(response.request().postDataJSON().allowExternal,true)
    return (await response.json()).id
  }
  assert.equal(listRequests,0)
  const summary=dialog.locator('summary').filter({hasText:'Мои отложенные запросы ИИ'})
  await summary.click()
  await expect(dialog.getByText('Отложенных запросов пока нет.')).toBeVisible()
  assert.equal(listRequests,1)
  await summary.click()
  const first=await enqueue()
  const queue=dialog.locator('details').filter({has:editor.locator('summary').filter({hasText:'Мои отложенные запросы ИИ'})}).last()
  await expect(queue.getByText(/Генерация текста · Ожидает/)).toBeVisible()
  await queue.getByRole('button',{name:'Отменить запрос'}).click()
  await expect(queue.getByText(/Генерация текста · Отменён/)).toBeVisible()
  const second=await enqueue()
  assert.notEqual(first,second)
  // Only completion by the AI worker is simulated. Enqueue, cancel, listing and result reads use the real API.
  const generated='Готовый ответ тестовой модели'
  const updated=await pool.query("UPDATE deferred_editor_ai SET state='done',result=$2 WHERE id=$1 AND state='waiting'",[second,{body:generated}])
  assert.equal(updated.rowCount,1)
  await expect(queue.getByRole('button',{name:'Открыть ответ'})).toBeVisible({timeout:12000})
  await queue.getByRole('button',{name:'Открыть ответ'}).click()
  await expect(queue.getByText(generated,{exact:true})).toBeVisible()
  await expect(dialog.getByLabel('Текст поста',{exact:true})).toHaveValue(text)
  await queue.getByRole('button',{name:'Применить к текущему материалу'}).click()
  await expect(dialog.getByLabel('Текст поста',{exact:true})).toHaveValue(generated)
  const olderTitle='Самый ранний запрос'
  await pool.query(`INSERT INTO deferred_editor_ai(id,org_id,actor_id,request_hash,payload,state,created_at)
    SELECT gen_random_uuid(),org_id,actor_id,'history-'||n,jsonb_build_object('action','generate','title',
      CASE WHEN n=100 THEN $2::text ELSE 'Архив '||n END),'cancelled',now()-interval '1 day'
    FROM deferred_editor_ai CROSS JOIN generate_series(1,100) n WHERE id=$1`,[second,olderTitle])
  await queue.getByRole('button',{name:'Обновить очередь'}).click()
  await queue.getByRole('button',{name:'Более ранние запросы'}).click()
  await expect(queue.locator('li')).toHaveCount(2)
  await queue.getByRole('button',{name:'К более новым запросам'}).click()
  await expect(queue.locator('li')).toHaveCount(100)
  const reviewTitle='Отложенная рецензия'
  const documentId=randomUUID(), quote='Точный фрагмент документа'
  await pool.query(`INSERT INTO deferred_editor_ai(id,org_id,actor_id,request_hash,payload,state,result)
    SELECT gen_random_uuid(),org_id,actor_id,'review-evidence',$2,'done',$3 FROM deferred_editor_ai WHERE id=$1`,
    [second,{action:'review',title:reviewTitle,evidence:[{date:'2026-03-19',excerpt:quote,knowledgeRef:{documentId,revision:2,page:3}}]},
      {findings:[{quote:text,comment:'Сверьте с документом',source:1}]}])
  await queue.getByRole('button',{name:'Обновить очередь'}).click()
  const review=queue.locator('li').filter({hasText:reviewTitle})
  await review.getByRole('button',{name:'Открыть ответ'}).click()
  await review.getByText('Источник № 1').click()
  await expect(review.getByText(quote)).toBeVisible()
  await expect(review.getByRole('link',{name:/^Открыть редакцию/})).toHaveAttribute('href','/api/organizations/parks/knowledge-documents/'+documentId+'/revisions/2/pages/3')

})
