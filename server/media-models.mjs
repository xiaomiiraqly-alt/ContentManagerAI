import {randomUUID,createHash} from 'node:crypto'
import {readFile,stat} from 'node:fs/promises'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {listFreeAiRoutes,reserveFreeAiRoute,finishFreeAiRoute} from './free-ai-providers.mjs'
const problem=(statusCode,message)=>Object.assign(Error(message),{statusCode})
const kinds={vision:['ollama','llama.cpp'],ocr:['local-cli','ollama','llama.cpp'],asr:['local-cli'],'image-generation':['local-cli','comfyui'],'video-generation':['comfyui']}
const defaults=[['ocr','tesseract-rus-eng'],['asr','whisper-ru'],['image-generation','sd-default']]
export async function mediaRoutes(db,org,actor,operation){
  if(defaults.some(([op])=>op===operation)){
    await db.transaction(async tx=>{
      const provider=(await tx.execute(sql`INSERT INTO free_ai_providers(id,org_id,name,kind,base_url,local,enabled,free_confirmed,request_limit,window_seconds,updated_by)
        SELECT ${randomUUID()},${org},'Локальные инструменты','local-cli','http://127.0.0.1',true,true,true,1000,86400,${actor}
        WHERE EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${org} AND u.id=${actor} AND NOT u.disabled AND m.role IN ('editor','admin','approver'))
          AND NOT EXISTS(SELECT 1 FROM free_ai_providers WHERE org_id=${org} AND kind='local-cli'
            AND base_url='http://127.0.0.1' AND key_alias='' AND removed_at IS NOT NULL)
        ON CONFLICT(org_id,kind,base_url,key_alias) WHERE removed_at IS NULL DO NOTHING RETURNING id`)).rows[0]
      if(provider)for(const [op,model] of defaults)await tx.execute(sql`INSERT INTO free_ai_routes(provider_id,operation,model,priority,allow_external,free_confirmed) VALUES(${provider.id},${op},${model},10000,false,true)`)
    })
  }
  const {routes}=await listFreeAiRoutes(db,{org,actor,operation})
  return routes.filter(r=>r.local && kinds[operation]?.includes(r.kind))
}
export async function selectedRecognitionKey(db,org,kind,key){
  const op=kind==='ocr'?'ocr':'asr'
  const {rows}=await db.execute(sql`SELECT p.id,p.revision,p.enabled,p.kind,r.model,r.priority FROM free_ai_routes r JOIN free_ai_providers p ON p.id=r.provider_id WHERE p.org_id=${org} AND r.operation=${op} ORDER BY p.id,r.model`)
  const fingerprints=await Promise.all(rows.filter(r=>r.kind==='local-cli').map(async r=>{
    try{
      const p=await mediaProfile({operation:op,model:r.model})
      if(!p.modelPath)return [r.model,p.language]
      const f=await stat(p.modelPath,{bigint:true})
      return [r.model,p.language,p.modelPath,String(f.size),String(f.mtimeNs),String(f.ctimeNs)]
    }catch{return [r.model,'unavailable']}
  }))
  return createHash('sha256').update(JSON.stringify([key,rows,fingerprints])).digest('hex')
}
export async function withMediaRoute(db,org,actor,operation,execute){
  const routes=await mediaRoutes(db,org,actor,operation)
  if(!routes.length)throw problem(503,'Назначьте разрешённую локальную модель для операции '+operation+'.')
  let failure
  for(const route of routes){
    if(route.exhausted)continue
    const reservation=await reserveFreeAiRoute(db,{org,actor,operation,...route,tokens:['ollama','llama.cpp'].includes(route.kind)?Math.min(4096,route.modelOptions?.contextTokens||4096):0})
    if(!reservation.ok)continue
    try{return {value:await execute(reservation.route),model:route.model}}catch(e){failure=e}
    finally{await finishFreeAiRoute(db,reservation,null)}
  }
  throw failure || problem(429,'Квоты доступных локальных моделей исчерпаны.')
}
const profile=z.object({operation:z.enum(['asr','ocr','image-generation','video-generation']),modelPath:z.string().optional(),language:z.string().regex(/^[a-z]{2,3}(\+[a-z]{2,3})*$/).optional(),graph:z.record(z.string(),z.object({class_type:z.string(),inputs:z.record(z.string(),z.unknown())})).optional(),promptNode:z.string().optional(),promptField:z.string().optional(),outputNode:z.string().optional()})
export async function mediaProfile(route){
  const entries=JSON.parse(await readFile(process.env.MEDIA_MODEL_PROFILES || new URL('./media-model-profiles.json',import.meta.url),'utf8'))
  const defaultProfiles={'whisper-ru':{operation:'asr',modelPath:process.env.WHISPER_MODEL_PATH,language:'ru'},'tesseract-rus-eng':{operation:'ocr',language:'rus+eng'},'sd-default':{operation:'image-generation',modelPath:process.env.SD_MODEL_PATH}}
  const value=profile.safeParse(Object.hasOwn(entries,route.model)?entries[route.model]:defaultProfiles[route.model])
  if(!value.success||value.data.operation!==route.operation)throw problem(503,'Для модели не настроен серверный профиль указанной операции.')
  return value.data
}
async function request(route,path,body,signal,maxBytes=1024*1024){
  if(!route.local || !route.localModelOrigin || new URL(route.baseUrl).origin!==route.localModelOrigin)throw problem(403,'Транспорт принимает разрешённую локальную модель.')
  const response=await fetch(route.baseUrl.replace(/\/$/,'')+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,redirect:'error',signal})
  if(!response.ok){await response.body?.cancel();throw problem(503,'Локальный сервис вернул HTTP '+response.status+'.')}
  const chunks=[];let n=0
  for await(const chunk of response.body){n+=chunk.length;if(n>maxBytes)throw problem(413,'Вывод модели превышает предел размера.');chunks.push(chunk)}
  return Buffer.concat(chunks)
}
export async function vision(route,prompt,images){
  if(/(?:^|[-:])cloud(?:$|[:/])/i.test(route.model))throw problem(403,'Для обработки медиа требуется локальная модель.')
  const ollama=route.kind==='ollama',base64=images.map(b=>b.toString('base64'))
  const body=ollama?{model:route.model,stream:false,format:'json',messages:[{role:'user',content:prompt,images:base64}]}:
    {model:route.model,stream:false,max_tokens:1600,response_format:{type:'json_object'},messages:[{role:'user',content:[{type:'text',text:prompt},...base64.map(b=>({type:'image_url',image_url:{url:'data:image/png;base64,'+b}}))]}]}
  const answer=JSON.parse(await request(route,ollama?'/api/chat':'/chat/completions',body,AbortSignal.timeout(90000)))
  return JSON.parse(ollama?answer.message?.content:answer.choices?.[0]?.message?.content)
}
export async function comfyGenerate(route,prompt){
  const p=await mediaProfile(route),graph=p.graph
  const offlineNodes=new Set(['CheckpointLoaderSimple','UNETLoader','CLIPLoader','VAELoader','CLIPTextEncode','EmptyHunyuanLatentVideo','EmptyLatentImage','ModelSamplingSD3','KSampler','VAEDecode','CreateVideo','SaveVideo','SaveImage'])
  if(!graph || Object.values(graph).some(node=>!offlineNodes.has(node.class_type)))throw problem(422,'В локальном графе разрешены только узлы загрузки локальных весов, выборки и сохранения.')
  const inputs=graph?.[p.promptNode]?.inputs
  if(graph[p.promptNode]?.class_type!=='CLIPTextEncode' || p.promptField!=='text' || typeof inputs?.text!=='string' || graph[p.outputNode]?.class_type!==(route.operation==='video-generation'?'SaveVideo':'SaveImage'))throw problem(503,'Проверьте вход текста и узел результата графа ComfyUI.')
  inputs[p.promptField]=prompt
  const signal=AbortSignal.timeout(540000),queued=JSON.parse(await request(route,'/prompt',{prompt:graph,client_id:randomUUID()},signal))
  const id=z.uuid().parse(queued.prompt_id)
  for(;;){
    const history=JSON.parse(await request(route,'/history/'+id,null,signal))[id]
    if(history?.status?.status_str==='error')throw problem(503,'Локальный граф завершился ошибкой.')
    const result=history?.outputs?.[p.outputNode]
    if(result){
      const files=[...(result.images||[]),...(result.gifs||[]),...(result.videos||[])]
      const file=files.find(v=>v.type==='output' && typeof v.filename==='string' && !/[\\/]/.test(v.filename) && !String(v.subfolder||'').split(/[\\/]/).includes('..') &&
        (route.operation==='video-generation'?/\.mp4$/i:/\.(png|jpe?g|webp)$/i).test(v.filename))
      if(!file)throw problem(422,'Выходной узел должен сохранить изображение или MP4 в output.')
      return request(route,'/view?'+new URLSearchParams({filename:file.filename,type:'output',subfolder:file.subfolder||''}),null,signal,route.operation==='video-generation'?32*1024*1024:10*1024*1024)
    }
    await new Promise(resolve=>setTimeout(resolve,1500))
  }
}
