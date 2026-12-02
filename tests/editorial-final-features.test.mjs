import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import sharp from 'sharp'
import {inspectFreeModels,requestFreeEditorial} from '../server/free-ai-transport.mjs'
import {compareSources} from '../src/source-comparison.js'
import {parseEditorialCompletion} from '../ai-server.js'
import {analyzePractice} from '../server/archive-practice.mjs'
import {differenceHash,similarHash} from '../server/perceptual-repeats.mjs'

test('каталог, фактические параметры запроса, тарифный контекст и остановка транспорта на loopback',async t=>{
  const received=[],out={choices:[{message:{content:'Ответ'}}],usage:{total_tokens:5}}
  let accept
  const started=new Promise(resolve=>{accept=resolve})
  const server=createServer(async(req,res)=>{
    if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'local'}]}))
    const input=JSON.parse((await Array.fromAsync(req)).join(''));received.push(input)
    if(input.temperature===1){accept();return}
    res.setHeader('x-ratelimit-remaining-requests','20');res.end(JSON.stringify(out))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const config={kind:'llama.cpp',model:'local',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',modelOptions:{temperature:0,outputTokens:40,contextTokens:20000}}
  assert.deepEqual((await inspectFreeModels(config)).data.models,['local'])
  const input={action:'process-step',channels:[],body:'Задание',title:'Пример',category:''}
  const result=await requestFreeEditorial(input,config)
  assert.equal(result.status,200);assert.equal(result.limits['x-ratelimit-remaining-requests'],'20')
  assert.equal(received[0].temperature,0);assert.equal(received[0].max_tokens,40)
  assert.equal((await requestFreeEditorial(input,{...config,modelOptions:{contextTokens:128}})).status,422)
  const controller=new AbortController()
  const pending=requestFreeEditorial(input,{...config,modelOptions:{temperature:1}},{signal:controller.signal})
  await started;controller.abort();assert.equal((await pending).status,503)
})
test('дословные основания сравнений, типизированный результат, архивные наблюдения и визуальные повторы',async()=>{
  const texts=['Сосновый лес занимает 120 га.','Сосновый лес занимает 140 га.']
  const rows=texts.map((text,i)=>({excerpt:text,url:'https://example.test/'+i}))
  assert.equal(compareSources(rows)[0].reason,'Разные числовые показатели с одинаковой единицей')
  const args={action:'eco-advice',resultSchema:{type:'object',properties:{priority:{type:'integer'}},required:['priority'],additionalProperties:false}}
  const parse=v=>parseEditorialCompletion(args,{choices:[{message:{content:JSON.stringify(v)}}]})
  assert.equal(parse({priority:2}).data.structured.priority,2)
  assert.equal(parse({priority:'два'}).status,502)
  const archive=analyzePractice('vk',rows.map((r,i)=>({id:String(i),original_text:r.excerpt+' #лес',source_url:r.url,
    published_at:'2026-03-01T10:00:00Z',metadata:{rubric:'Лес',statistics:{views:100*(i+1)}}})))
  assert.equal(archive.metrics[0].median,150);assert.equal(archive.series[0].count,2);assert.ok(archive.suggestions.some(s=>s.key==='schedule'))
  const solid=color=>sharp({create:{width:64,height:64,channels:3,background:color}}).png().toBuffer()
  const a=await solid('#ff1818'),b=await solid('#ff1a1a'),c=await solid('#1414ff')
  assert.equal(similarHash(await differenceHash(a),await differenceHash(b)),true)
  assert.equal(similarHash(await differenceHash(a),await differenceHash(c)),false)
})
