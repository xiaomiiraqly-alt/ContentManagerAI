import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {temporaryEditorialApi} from './temporary-editorial-api.mjs'

test('согласование перепроверяет версии, а генерация связывает автоматически найденный первоисточник',async t=>{
  const {request,pool,prefix}=await temporaryEditorialApi(t)
  const calls=[]
  const model=createServer(async(req,res)=>{
    const payload=JSON.parse((await Array.fromAsync(req)).join('')),context=JSON.parse(payload.messages[1].content)
    calls.push({model:payload.model,context})
    const answer=payload.model==='reviewer'?{findings:context.body.includes('Ошибка')?[{quote:'Ошибка',comment:'Сверьте число',severity:'critical',replacement:'Уточнить',source:null}]:[]}:
      {body:'В парке встречается филин.',versions:{telegram:'В парке встречается филин.'},hashtags:['#Парк'],citations:[{quote:'филин',source:1}]}
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}],usage:{total_tokens:12}}))
  })
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve))
  t.after(()=>{model.closeAllConnections();model.close()})
  await request(prefix+'/free-ai-providers/'+randomUUID(),'PUT',{name:'Два локальных обработчика',revision:0,kind:'llama.cpp',local:true,
    baseUrl:'http://127.0.0.1:'+model.address().port+'/v1',enabled:true,freeConfirmed:false,requestLimit:20,windowSeconds:3600,
    routes:['generate','review'].map((operation,i)=>({operation,model:i?'reviewer':'writer',priority:0,allowExternal:false,freeConfirmed:false}))})
  await request(prefix+'/knowledge-references/'+randomUUID(),'PUT',{revision:0,kind:'species',name:'Филин',information:'В парке встречается филин.',
    url:'https://example.test/filin',checkedOn:'2025-01-02',validUntil:null})
  const gen=await request('/editor-ai','POST',{organization:'parks',action:'generate',title:'Филин',category:'',body:'Филин',channels:['telegram']})
  assert.equal(gen.selectedSources[0].url,'https://example.test/filin');assert.equal(gen.citations[0].source,1)
  const fid=randomUUID(),audit=await request(prefix+'/fact-research','POST',{facts:[{id:fid,claim:'В парке встречается филин.'}]})
  assert.equal(audit[0].evidence[0].url,'https://example.test/filin')
  const id=randomUUID(),post={organization:'parks',status:'review',title:'Филин',body:'Ошибка про филина',platforms:['telegram'],placed:[],facts:[{id:fid,claim:'В парке встречается филин.',verified:false,sourceId:''}],sources:[],tag:'',date:''}
  await pool.query('INSERT INTO materials(id,org_id,title,body,content) VALUES($1,$2,$3,$4,$5)',[id,'parks',post.title,post.body,post])
  const declined=await request('/posts/'+id+'/workflow','POST',{kind:'approve',revision:1},409)
  assert.match(declined.error,/Критическая ошибка/)
  post.body='Филин в парке.'
  await pool.query('UPDATE materials SET body=$1,content=$2,revision=2 WHERE id=$3',[post.body,post,id])
  await request('/posts/'+id+'/workflow','POST',{kind:'approve',revision:2})
  assert.equal((await pool.query('SELECT snapshot FROM material_approvals WHERE material_id=$1',[id])).rows[0].snapshot.releaseReview.mode,'model')
  const linked=await request(prefix+'/fact-research','POST',{facts:[{id:fid,claim:'В парке встречается филин.'}]})
  assert.ok(linked[0].dependencies.some(s=>s.id===id&&s.revision===2&&s.approved))
  assert.deepEqual(calls.map(c=>c.model),['writer','reviewer','reviewer'])
  assert.ok(calls.every(c=>c.context.evidence.some(s=>s.excerpt.includes('филин'))))
})
