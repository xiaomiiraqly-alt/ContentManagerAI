import {migrateOpsDatabase} from './ops-migrations.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import Fastify from 'fastify'
import sharp from 'sharp'
import EmbeddedPostgres from 'embedded-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerPhotoAnalysis} from '../server/photo-analysis.mjs'
import {registerVideoLibrary} from '../server/video-library.mjs'
import {registerMediaAcquisition,registerImageWorker} from '../server/media-acquisition.mjs'
import {registerAssetRecognition} from '../server/asset-recognition.mjs'
import {registerPublicationCopies} from '../server/publication-copy.mjs'
import {prepareDeliveryMedia} from '../server/delivery-media.mjs'
import {mediaRoutes} from '../server/media-models.mjs'
import {testDatabasePool} from './test-database-pool.mjs'
const run=promisify(execFile),hash=b=>createHash('sha256').update(b).digest('hex')
const close=server=>new Promise(resolve=>server.close(resolve))
const listen=async server=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return server.address().port}
test('local media registry, quotas, protected generation, speech/OCR and independent publication hashes',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cm-media-gateway-')),socket=createServer(),port=await listen(socket)
  await close(socket)
  const password=randomUUID(),pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify(),actor=randomUUID(),viewer=randomUUID(),users=async req=>({id:req.headers.viewer?viewer:actor})
  const fail=(statusCode,message)=>{throw Object.assign(Error(message),{statusCode})}
  const cleanup=[]
  t.after(async()=>{for(const fn of cleanup)await fn();await app.close();await closePool();await pg.stop();await rm(dir,{recursive:true,force:true})})
  await migrateOpsDatabase(pool)
  await pool.query("INSERT INTO users VALUES($1,'media-editor','fixture',false),($2,'viewer','fixture',false)",[actor,viewer])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor'),($2,'parks','viewer')",[actor,viewer])
  const textImage=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="850" height="180"><rect width="100%" height="100%" fill="white"/><text x="20" y="115" font-family="sans-serif" font-size="76">NATURE PARK</text></svg>')).png().toBuffer()
  const photo=await sharp(textImage).withExif({IFD0:{Artist:'Private camera owner'}}).jpeg().toBuffer()
  const movie=join(dir,'movie.mp4')
  await run('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x240:r=8','-f','lavfi','-i','sine=frequency=340','-t','2','-c:v','libx264','-threads','1','-c:a','aac',movie])
  const movieBytes=await readFile(movie)
  async function asset(name,bytes){const id=randomUUID();await writeFile(join(dir,id),bytes);await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks',$2,$3,'clean',$4)",[id,name,bytes.length,hash(bytes)]);return id}
  const original=await asset('photo.jpg',photo),clip=await asset('clip.mp4',movieBytes)
  registerPublicationCopies(app,db,users,fail,dir);registerPhotoAnalysis(app,db,users,fail,dir)
  registerVideoLibrary(app,db,users,fail,dir);registerAssetRecognition(app,db,users,fail,dir);registerMediaAcquisition(app,db,users,dir)
  const post=(url,payload,headers={})=>app.inject({method:'POST',url,payload,headers})
  const url='/api/assets/'+original+'/publication-copy?sha256='+hash(photo)
  const info=(await app.inject(url+'&info=1')).json(),copy=await app.inject(url+'&copy='+info.sha256)
  assert.equal(copy.statusCode,200);assert.equal(hash(copy.rawPayload),info.sha256);assert.notEqual(info.sha256,info.sourceSha256)
  assert.equal((await sharp(copy.rawPayload).metadata()).exif,undefined);assert.deepEqual(await readFile(join(dir,original)),photo)
  assert.equal((await app.inject(url+'&copy='+'0'.repeat(64))).statusCode,409)
  await pool.query("UPDATE assets SET state='quarantine' WHERE id=$1",[original])
  assert.equal((await app.inject(url)).statusCode,404)
  await pool.query("UPDATE assets SET state='clean' WHERE id=$1",[original])
  const attached=await prepareDeliveryMedia(db,{platforms:['telegram'],channelFiles:{telegram:[{id:original,name:'photo.jpg',caption:''}]},approvedFiles:{[original]:{name:'photo.jpg',sha256:hash(photo)}}},'parks','',dir,'telegram')
  assert.deepEqual(Buffer.from(await attached.attachments[0].blob.arrayBuffer()),copy.rawPayload)
  const promptId=randomUUID();let submitted=false,imageOutput=false,failedRouteAttempts=0
  const fixture=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk)
    const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null
    if(req.url==='/api/chat'){
      if(body.model==='offline-vision'){failedRouteAttempts++;res.statusCode=503;res.end();return}
      const prompt=body.messages[0].content
      const imgs=body.messages[0].images;assert.equal(imgs.length,1);assert.ok(Buffer.from(imgs[0],'base64').length>100)
      const n=JSON.parse(prompt.slice(prompt.lastIndexOf(' [[')+1)).length
      res.end(JSON.stringify({message:{content:JSON.stringify({scores:Array.from({length:n},(_,i)=>({index:i+1,score:90-i,reason:'Сохранён главный объект'}))})}}))
    }else if(req.url==='/prompt'){
      imageOutput=Object.hasOwn(body.prompt,'image');assert.equal(body.prompt['4'].inputs.text,'Закат над озером');submitted=true;res.end(JSON.stringify({prompt_id:promptId}))
    }else if(req.url==='/history/'+promptId)res.end(JSON.stringify({[promptId]:{outputs:imageOutput?{image:{images:[{filename:'lake.png',type:'output'}]}}:{11:{videos:[{filename:'lake.mp4',subfolder:'cm',type:'output'}]}}}}))
    else if(req.url.startsWith('/view?'))res.end(imageOutput?textImage:movieBytes)
    else{res.statusCode=404;res.end()}
  })
  const gatewayPort=await listen(fixture);cleanup.push(()=>close(fixture))
  async function provider(kind,model,operation,priority,limit=15){
    const id=randomUUID()
    await pool.query("INSERT INTO free_ai_providers(id,org_id,name,kind,base_url,local,enabled,request_limit,window_seconds,updated_by) VALUES($1,'parks',$2,$3,$4,true,true,$5,86400,$6)",[id,model,kind,'http://127.0.0.1:'+gatewayPort,limit,actor])
    await pool.query('INSERT INTO free_ai_routes VALUES($1,$2,$3,$4,false,true)',[id,operation,model,priority])
    return id
  }
  const localVision=await provider('ollama','local-vision','vision',1)
  await pool.query("INSERT INTO free_ai_routes VALUES($1,'vision','offline-vision',0,false,true)",[localVision])
  const comfy=await provider('comfyui','wan21-local','video-generation',1)
  const score=await post('/api/assets/'+original+'/photo-composition',{width:400,height:400,semantic:true})
  assert.equal(score.statusCode,200,score.body);assert.equal(score.json()[0].model,'local-vision')
  const story=await post('/api/assets/'+clip+'/video-scenes',{start:0,semantic:true})
  assert.equal(story.statusCode,200,story.body);assert.ok(story.json().length)
  assert.equal(failedRouteAttempts,2)
  const base='/api/organizations/parks/video-generation'
  assert.equal((await post(base,{prompt:'Закат над озером'},{viewer:'yes'})).statusCode,403)
  const job=await post(base,{prompt:'Закат над озером'})
  assert.equal(job.statusCode,202,job.body)
  let work;await registerImageWorker({createQueue:async()=>{},work:async(name,options,fn)=>{work=fn},schedule:async()=>{}},pool,dir)
  await work()
  const row=(await app.inject(base)).json().find(r=>r.id===job.json().id)
  assert.ok(submitted);assert.equal(row.assetState,'quarantine',JSON.stringify(row));assert.equal(row.model,'wan21-local')
  assert.deepEqual(await readFile(join(dir,row.assetId)),movieBytes)
  const profiles=join(dir,'profiles.json'),fixtureOutput=join(dir,'fixture-transcript.json')
  await writeFile(fixtureOutput,JSON.stringify({transcription:[{offsets:{from:0,to:800},text:'Контрольный фрагмент'}]}))
  // execFile needs a native executable on Windows. Both fixtures inspect the actual FFmpeg WAV.
  const transcriptCli=join(dir,process.platform==='win32'?'whisper-fixture.exe':'whisper-fixture')
  if(process.platform==='win32'){
    const source=join(dir,'whisper-fixture.cs')
    await writeFile(source,`using System;
using System.IO;
using System.Text;
class Fixture {
  static int Main(string[] args) {
    var wav = File.ReadAllBytes(args[Array.IndexOf(args, "-f") + 1]);
    if (Encoding.ASCII.GetString(wav, 0, 4) != "RIFF" || Encoding.ASCII.GetString(wav, 8, 4) != "WAVE") return 1;
    File.Copy(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "fixture-transcript.json"), args[Array.IndexOf(args, "-of") + 1] + ".json");
    return 0;
  }
}`)
    const csc=join(process.env.SystemRoot,'Microsoft.NET','Framework','v4.0.30319','csc.exe')
    await run(csc,['/nologo','/out:'+transcriptCli,source])
  }else{
    await writeFile(transcriptCli,`#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path'),args=process.argv
const wav=fs.readFileSync(args[args.indexOf('-f')+1])
if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')process.exit(1)
fs.copyFileSync(path.join(__dirname,'fixture-transcript.json'),args[args.indexOf('-of')+1]+'.json')
`,{mode:0o700})
  }
  await writeFile(profiles,JSON.stringify({'image-graph':{operation:'image-generation',promptNode:'4',promptField:'text',outputNode:'image',graph:{4:{class_type:'CLIPTextEncode',inputs:{text:''}},image:{class_type:'SaveImage',inputs:{}}}},'tesseract-rus-eng':{operation:'ocr',language:'eng'},'whisper-ru':{operation:'asr',modelPath:join(dir,'model.bin'),language:'ru'}}))
  const prior=[process.env.MEDIA_MODEL_PROFILES,process.env.WHISPER_CLI_PATH]
  process.env.MEDIA_MODEL_PROFILES=profiles;process.env.WHISPER_CLI_PATH=transcriptCli
  cleanup.push(()=>{for(const [i,key] of ['MEDIA_MODEL_PROFILES','WHISPER_CLI_PATH'].entries()){if(prior[i])process.env[key]=prior[i];else delete process.env[key]}})
  await pool.query("INSERT INTO free_ai_routes VALUES($1,'image-generation','image-graph',0,false,true)",[comfy])
  const imageBase='/api/organizations/parks/image-generation',img=await post(imageBase,{prompt:'Закат над озером'})
  assert.equal(img.statusCode,202,img.body);await work()
  const rendered=(await app.inject(imageBase)).json().find(r=>r.id===img.json().id)
  assert.equal(rendered.assetState,'quarantine',JSON.stringify(rendered));assert.deepEqual(await readFile(join(dir,rendered.assetId)),textImage)
  const ocr=await post('/api/assets/'+original+'/ocr',{});assert.equal(ocr.statusCode,200,ocr.body);assert.match(ocr.json().text,/NATURE PARK/)
  const speech=await post('/api/assets/'+clip+'/transcript',{});assert.equal(speech.statusCode,200,speech.body);assert.equal(speech.json().segments[0].end,800)
  const used=(await pool.query("SELECT DISTINCT operation FROM free_ai_reservations WHERE completed_at IS NOT NULL")).rows.map(v=>v.operation).sort()
  assert.deepEqual(used,['asr','image-generation','ocr','video-generation','vision'])
  await pool.query("UPDATE free_ai_providers SET removed_at=now() WHERE org_id='parks' AND kind='local-cli'")
  await mediaRoutes(db,'parks',actor,'ocr')
  const remaining=await pool.query("SELECT id FROM free_ai_providers WHERE org_id='parks' AND kind='local-cli' AND removed_at IS NULL")
  assert.equal(remaining.rowCount,0)
})
