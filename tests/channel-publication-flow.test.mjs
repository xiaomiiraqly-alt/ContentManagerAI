import {editorStep} from './editor-sections.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {launchTestBrowser} from './test-browser.mjs'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'
import {channelConnections} from '../server/channel-connections.mjs'
import {calendarEditions,channelEnvironment} from '../src/channel-address.js'
import {adaptationChanges} from '../src/editorial-fields.js'
import {visualFrame} from '../src/visual-layout.js'

test('две версии одной сети и пробы мастера на настоящем API, с проверкой бинарного оригинала',async t=>{
  const {request,actor,pool,org,prefix,root,url,cookie}=await temporaryEditorialApi(t)
  const address=randomUUID(),key='telegram~'+address,channel=await request(prefix+'/channels','POST',{platform:'telegram',address,displayName:'Выезды'})
  assert.equal(channel.platform,key);assert.equal(channel.network,'telegram')
  const browser=await launchTestBrowser()
  t.after(()=>browser.close())
  const context=await browser.newContext()
  await context.addCookies([{name:'session',value:cookie,url,httpOnly:true,sameSite:'Lax'}])
  const page=await context.newPage()
  await page.goto(url+'/#calendar')
  await page.getByRole('button',{name:'Новый пост',exact:true}).click()
  const editor=page.locator('.post-editor')
  await editorStep(page,'Планирование')
  await editor.getByRole('checkbox',{name:'Выезды',exact:true}).check()
  await editorStep(page,'Публикация')
  await editor.getByRole('button',{name:'Выезды',exact:true}).click()
  await editorStep(page,'Планирование')
  await editor.getByText('Свои даты и время для каналов',{exact:true}).click()
  await editor.getByRole('group',{name:'Выезды',exact:true}).getByLabel('Дата канала').fill('2030-01-05')
  await context.close()

  const env={TELEGRAM_TOKEN_PARKS:'base',TELEGRAM_TARGET_PARKS:'-100111',['TELEGRAM_TOKEN_'+channelEnvironment(org,key)]:'second',['TELEGRAM_TARGET_'+channelEnvironment(org,key)]:'-100222'}
  assert.equal((await channelConnections(pool,'telegram',env,'delivery')).find(r=>r.channel===channel.id).target,'-100222')
  await request(prefix+'/template','PUT',{platform:key,scope:'',layout:'{текст} {тег}',tag:'#выезды',revision:0})
  assert.equal((await request('/workspace')).templates.filter(r=>r.platform===key).length,1)
  const id=randomUUID(),post={title:'План выездов',organization:org,status:'draft',platform:'telegram',platforms:['telegram',key],date:'2030-01-03',time:'09:00',body:'Общие сведения',versions:{telegram:'Версия 1',[key]:'Вторая версия'},channelSchedule:{[key]:{date:'2030-01-05',time:'12:00'}}}
  const saved=await request('/posts/'+id,'PUT',post)
  assert.deepEqual(calendarEditions(await request('/posts/'+id)).map(r=>[r.date,r.platforms]),[['2030-01-03',['telegram']],['2030-01-05',[key]]])
  const calendarQuery='/posts/window?org=parks&scope=calendar&from=2030-01-05&to=2030-01-05&platform='
  assert.deepEqual((await request(calendarQuery+key)).items.map(r=>r.id),[id])
  assert.deepEqual((await request(calendarQuery+'telegram')).items,[])
  const settings=prefix+'/editorial-catalog?'
  await request(settings+'kind=layer&scope=channel:'+key,'PUT',{revision:0,value:{maxLength:'3',sourceRequired:'yes'}})
  await request('/posts/'+id+'/workflow','POST',{kind:'mark_ready',revision:saved.revision},422)
  const withSource={...post,revision:saved.revision,sources:[{id:randomUUID(),date:'2026-01-01',url:'https://example.org/evidence',excerpt:'Подтверждённое сообщение'}]}
  const v2=await request('/posts/'+id,'PUT',withSource)
  await request('/posts/'+id+'/workflow','POST',{kind:'mark_ready',revision:v2.revision},422)
  await request(settings+'kind=layer&scope=channel:'+key,'PUT',{revision:1,value:{maxLength:'60',sourceRequired:'yes'}})
  await request('/posts/'+id+'/workflow','POST',{kind:'mark_ready',revision:v2.revision})
  await request('/posts/'+id+'/workflow','POST',{kind:'confirm',revision:v2.revision,channel:channel.id})
  assert.deepEqual((await request('/posts/'+id)).placed,[channel.id])
  await request(settings+'kind=setup','PUT',{revision:0,value:{generation:'done'}},422)
  const op=randomUUID(),delivery=randomUUID()
  await pool.query("INSERT INTO ai_operations(id,org_id,actor_id,action,response_status,finished_at) VALUES($1,'parks',$2,'generate',200,now())",[op,actor])
  await pool.query("INSERT INTO channel_deliveries(id,material_id,revision,channel_id,requested_by,state,external_id,posted_at) VALUES($1,$2,$3,$4,$5,'sent','123',now())",[delivery,id,v2.revision,channel.id,actor])
  const proof=await request(settings+'kind=setup','PUT',{revision:0,value:{generation:'done',generationProof:op,placement:'done',placementProof:delivery}})
  assert.equal(proof.value.placementProof,delivery)
  const preflight=await request('/posts/'+id+'/preflight?revision='+v2.revision+'&channel='+key)
  assert.deepEqual(preflight.reasons,[]);assert.ok(preflight.approved)
  const other=randomUUID(),asset=randomUUID(),bytes=Buffer.from('video bytes without mp4 signature')
  await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks','clip.mp4',$2,'clean',$3)",[asset,bytes.length,createHash('sha256').update(bytes).digest('hex')])
  await writeFile(join(root,asset),bytes)
  const attachments={[key]:[{id:asset,name:'clip.mp4',caption:''}]}
  const v3=await request('/posts/'+other,'PUT',{...post,channelFiles:attachments})
  assert.match((await request('/posts/'+other+'/preflight?channel='+key+'&revision='+v3.revision)).reasons.join(' '),/MP4/)
  assert.deepEqual((await request('/posts/'+other+'/preflight?channel=telegram&revision='+v3.revision)).reasons,[])
  const palette={palette:'#101010',paletteText:'#aabbcc',paletteAccent:'#eecc88'}
  await request(settings+'kind=profile','PUT',{revision:0,value:{...palette,externalSearch:'deny'}})
  assert.equal(visualFrame('Анонс',palette).layers.at(-1).color,palette.paletteText)
  assert.ok(adaptationChanges('Анна Иванова открыла 2 площадки',{telegram:'Ирина Петрова открыла 2 площадки'}).length)
})
