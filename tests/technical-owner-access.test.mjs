import assert from 'node:assert/strict'
import test from 'node:test'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'

test('администратор управляет рабочими материалами, техническими подключениями и настройками управляет владелец',async t=>{
  const {request,pool,actor,prefix,url,cookie}=await temporaryEditorialApi(t)
  await pool.query("INSERT INTO memberships(user_id,org_id,role) VALUES($1,'ministry','admin')",[actor])
  const orgRoutes=['/ai-budget','/ai-operations','/ai-rules','/ai-rules/history','/editor-prompts/generate',
    '/model-routes','/ai-channel-routes','/free-ai-providers','/intake-bot-settings','/security-log',
    '/jobs/events','/jobs/center?view=usage','/jobs/center?view=blocks','/editorial-catalog/trials?type=generation']
  const globalRoutes=['/process-worker-control','/process-worker-control/switches','/delivery-control','/ai/providers']
  const routes=[...orgRoutes.map(path=>prefix+path),...globalRoutes]
  for(const route of routes)await request(route)
  const catalog=prefix+'/editorial-catalog?kind=profile'
  await request(catalog,'PUT',{revision:0,value:{externalSearch:'deny'}})
  await pool.query('UPDATE memberships SET delegated_admin=true WHERE user_id=$1',[actor])
  for(const route of routes)await request(route,'GET',null,403)
  for(const apiVersion of ['/v1','/api/v1']){
    const response=await fetch(url+apiVersion+prefix+'/ai-rules',{headers:{cookie:'session='+cookie}})
    assert.equal(response.status,403,apiVersion)
  }
  const channels=await request(prefix+'/delivery-connections')
  assert.ok(channels.length>0 && channels.every(channel=>!channel.policyEditable))
  const jobs=await request(prefix+'/jobs')
  assert.ok(Array.isArray(jobs.rows));assert.equal(jobs.overview,null)
  await request(prefix+'/jobs/center?view=tasks')
  const generated=await request('/editor-ai','POST',{organization:'parks',action:'generate',title:'Рабочая тема',
    category:'Новости',body:'Материал редакции',channels:['telegram'],background:true},202)
  assert.equal(generated.deferred,true)
  assert.ok((await request(prefix+'/jobs?type=ai')).rows.some(row=>row.id===generated.id))
  const orgMutations=[
    ['/ai-budget','PUT',{revision:0,limit:10}],
    ['/ai-rules','PUT',{revision:0,text:'Правило'}],
    ['/ai-rules/corrections','POST',{revision:0,before:'До',after:'После',rule:'Правило'}],
    ['/editor-prompts/generate','PUT',{revision:0,instruction:'Правило'}],
    ['/editor-prompts/generate/preview','POST',{instruction:'Правило',title:'Тема',body:'Текст'}],
    ['/ai-channel-routes','PUT',{channelId:'parks-vk',operation:'generate',providerId:null}],
    ['/intake-bot-settings','PUT',{provider:'telegram',chat:'42',credential:'tester',enabled:false,revision:0}],
    ['/delivery-policy','PUT',{rubric:'Новости',grace:10,action:'review'}],
    ['/jobs/retention','PUT',{days:45}],
    ['/editorial-catalog?kind=layer&scope=workspace','PUT',{revision:0,value:{policy:'Правило'}}],
    ['/editorial-catalog?kind=setup','PUT',{revision:0,value:{providers:'done'}}]
  ]
  for(const [path,method,input] of orgMutations)await request(prefix+path,method,input,403)
  await request(catalog,'PUT',{revision:1,value:{externalSearch:'allow'}},403)
  assert.equal((await request(catalog,'PUT',{revision:1,value:{audience:'Читатели'}})).value.externalSearch,'deny')
  await request('/channels/parks-telegram','PATCH',{url:'',external_id:'42',revision:1},403)
  await request('/channels/parks-telegram','PATCH',{url:'',display_name:'Наши публикации',revision:1})
  await request('/operations/channels/parks-telegram/check','POST',{},403)
  for(const control of ['/process-worker-control','/delivery-control'])await request(control,'PUT',{revision:1,paused:false},403)
  await request('/process-worker-control/switches','PUT',{operation:'generation',kind:'organization',id:'parks',revision:0,enabled:false},403)
  await pool.query("UPDATE memberships SET delegated_admin=false WHERE user_id=$1 AND org_id='parks'",[actor])
  const rules=await request(prefix+'/ai-rules','PUT',{revision:0,text:'Действующее правило'})
  assert.equal(rules.revision,1)
  assert.equal((await request(prefix+'/delivery-connections')).every(channel=>channel.policyEditable),true)
  assert.ok((await request(prefix+'/jobs')).overview)
  await request('/organizations/ministry/ai-rules','GET',null,403)
  await request('/delivery-control','GET',null,403)
  await request('/ai/providers','GET',null,403)
  const switches=await request('/process-worker-control/switches')
  assert.deepEqual(switches.scopes.filter(scope=>scope.kind==='organization').map(scope=>scope.id),['parks'])
  assert.ok(!switches.scopes.some(scope=>scope.kind==='global'))
})
