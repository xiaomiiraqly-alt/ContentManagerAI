import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'

const percentile=(numbers,p)=>numbers.toSorted((a,b)=>a-b)[Math.ceil(numbers.length*p)-1]
test('локальные бюджеты чтения, календаря и импорта при 20 организациях и 10 тысячах материалов',async t=>{
  const {request,pool,actor,url,cookie}=await temporaryEditorialApi(t)
  const day=new Date().toISOString().slice(0,10)
  await pool.query("INSERT INTO organizations(id,name) SELECT 'scale-'||g,'Тестовая организация '||g FROM generate_series(1,18) g")
  await pool.query("INSERT INTO channels(id,org_id,platform) SELECT o.id||'-'||p,o.id,p FROM organizations o CROSS JOIN unnest(ARRAY['vk','telegram','max']) p WHERE o.id LIKE 'scale-%'")
  await pool.query("INSERT INTO memberships SELECT $1,id,'admin' FROM organizations ON CONFLICT DO NOTHING",[actor])
  const organizations=(await pool.query('SELECT id FROM organizations ORDER BY id')).rows.map(r=>r.id)
  assert.equal(organizations.length,20)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM channels')).rows[0].n,60)
  async function seed(first,last){
    await pool.query(`INSERT INTO materials(id,org_id,title,body,planned_on,content)
      SELECT gen_random_uuid(),org,'Материал '||g,repeat('Тестовая запись ',14),planned_day,jsonb_build_object('organization',org,'date',coalesce(planned_day::text,''),'time','10:00','title','Материал '||g,'body',repeat('Тестовая запись ',14),'status','draft','platforms',jsonb_build_array('telegram'),'tag','Новости')
      FROM (SELECT g,($1::text[])[1+g%20] org,CASE WHEN g%4<>0 THEN $2::date+(g%5-2) END AS planned_day FROM generate_series($3::int,$4::int) g) s`,[organizations,day,first,last])
    await pool.query('ANALYZE materials')
  }
  async function measure(path,n){
    const data=[]
    for(let i=0;i<n+1;i++){const start=performance.now();await request(path);if(i)data.push(performance.now()-start)}
    return {samples:n,p50_ms:+percentile(data,.50).toFixed(2),p95_ms:+percentile(data,.95).toFixed(2),max_ms:+Math.max(...data).toFixed(2)}
  }
  const route=scope=>'/posts/window?org=all&from='+day+'&to='+day+'&scope='+scope+'&limit=100'
  const budgets={}
  for(const [first,last,n] of [[1,1000,8],[1001,10000,18]]){
    await seed(first,last)
    const page=await request(route('calendar'))
    assert.ok(page.items.length>0&&page.items.length<=100)
    if(page.next){
      const ids=new Set(page.items.map(row=>row.id)),next=await request(route('calendar')+'&cursor='+page.next)
      assert.ok(next.items.every(row=>!ids.has(row.id)))
    }
    const metrics={calendar:await measure(route('calendar'),n),bank:await measure(route('bank'),n),workspace:await measure('/workspace',n)}
    budgets[last]=metrics
  }
  const archive=Array.from({length:10000},(_,i)=>({externalId:'scale-'+i,text:'Контрольный импорт '+i,publishedAt:'2026-01-01T10:00:00Z'}))
  const before=performance.now()
  await request('/organizations/parks/archive/import','POST',{channel:'parks-telegram',items:archive})
  const archiveMs=+(performance.now()-before).toFixed(2)
  assert.equal((await pool.query("SELECT count(*)::int n FROM publication_archive WHERE channel_id='parks-telegram'")).rows[0].n,10000)
  console.log('API_SCALE '+JSON.stringify({budgets,imported:10000,archiveMs}))
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL});t.after(()=>browser.close())
  const context=await browser.newContext({viewport:{width:360,height:800}})
  await context.addCookies([{name:'session',value:cookie,url,httpOnly:true,sameSite:'Lax'}])
  const page=await context.newPage(),times=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',err=>console.log('CALENDAR_ERROR '+err.message))
  for(let i=0;i<6;i++){
    const start=performance.now()
    await page.goto(url+'/#calendar')
    await page.getByRole('heading',{name:'Контент-план',exact:true}).waitFor()
    await page.locator('.day-posts button').first().waitFor().catch(async error=>{throw new Error(error.message+' '+(await page.locator('body').innerText()).slice(0,600))})
    if(i)times.push(performance.now()-start)
  }
  const browserP95=+percentile(times,.95).toFixed(2)
  t.diagnostic(JSON.stringify({organizations:20,channels:60,materials:10000,read:budgets,imported:10000,import_ms:archiveMs,browser:'Chromium 360x800',browser_p95_ms:browserP95}))
  for(const m of Object.values(budgets[10000]))assert.ok(m.p95_ms<=500,'Превышен p95 чтения 500 мс: '+JSON.stringify(m))
  assert.ok(browserP95<=2000,'Превышен p95 календаря 2 секунды: '+browserP95)
  assert.ok(archiveMs<1800000)
})
