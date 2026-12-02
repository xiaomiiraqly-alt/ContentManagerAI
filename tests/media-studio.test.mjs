import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import sharp from 'sharp'
import {testDatabasePool} from './test-database-pool.mjs'
import {registerVideoLibrary} from '../server/video-library.mjs'
import {registerVisualLayouts} from '../server/visual-layout.mjs'
import {processNextVideo} from '../server/video-worker.mjs'
import {visualFrame} from '../src/visual-layout.js'
import {vtt} from '../server/video-studio.mjs'
import {clipCaptions} from '../server/video-export.mjs'
const run=promisify(execFile)
const fail=(statusCode,message)=>{throw Object.assign(Error(message),{statusCode})}

test('монтаж с заставкой, размерами и встроенными репликами, повтор и проверка прав автора',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cm-studio-test-'))
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID(),pg=new EmbeddedPostgres({databaseDir:join(dir,'pg'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise();await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop();await rm(dir,{recursive:true,force:true})})
  const migrate=async version=>pool.query(await readFile(new URL('../server/'+version+'.sql',import.meta.url),'utf8'))
  await migrate('001')
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  for(const name of ['004','006','007','008','019','023','082','088','091','102'])await migrate(name)
  await pool.query('ALTER TABLE video_exports ADD COLUMN on_hold boolean DEFAULT false, ADD COLUMN priority integer DEFAULT 0')
  const actor=randomUUID(),other=randomUUID(),id=randomUUID(),still=randomUUID()
  await pool.query("INSERT INTO users VALUES ($1,'editor','fixture',false),($2,'viewer','fixture',false)",[actor,other])
  await pool.query("INSERT INTO memberships VALUES($1,'parks','editor'),($2,'parks','viewer')",[actor,other])
  const user=async req=>({id:req.headers.actor || actor})
  registerVideoLibrary(app,db,user,fail,dir);registerVisualLayouts(app,db,user,fail,dir)
  const base='/api/assets/'+id+'/video-jobs'
  const post=(url,payload,editor=actor)=>app.inject({method:'POST',url,headers:{actor:editor},payload})
  const insert=async(id,name,bytes,origin)=>{await writeFile(join(dir,id),bytes);await pool.query(
    "INSERT INTO assets(id,org_id,name,bytes,state,sha256,origin) VALUES($1,'parks',$2,$3,'clean',$4,$5)",
    [id,name,bytes.length,createHash('sha256').update(bytes).digest('hex'),origin])}
  const image=await sharp({create:{width:160,height:80,channels:3,background:'#345678'}}).png().toBuffer()
  await insert(still,'Пейзаж.png',image,'generated')
  const frame=visualFrame('Красная книга');frame.layers[0].assetId=still;frame.fields={'вид':'Лебедь'}
  const target='/api/organizations/parks/visual-export',layout={frame,channel:'telegram'}
  const first=await post(target,layout)
  assert.equal(first.statusCode,200,first.body)
  assert.equal(first.json().state,'quarantine');assert.equal(first.json().origin,'generated')
  assert.equal((await post(target,layout)).json().id,first.json().id)
  assert.equal((await pool.query('SELECT source_id FROM visual_asset_sources WHERE asset_id=$1',[first.json().id])).rows[0].source_id,still)
  assert.equal((await post(target,layout,other)).statusCode,403)
  await pool.query("UPDATE assets SET state='quarantine' WHERE id=$1",[still])
  assert.equal((await post(target,layout)).statusCode,409)
  const path=join(dir,'original.mp4')
  await run('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=320x240:r=15','-f','lavfi','-i','sine=frequency=450','-t','4','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','aac',path])
  await insert(id,'Сюжет.mp4',await readFile(path),'unspecified')
  const cues=[{start:500,end:1500,text:'Первая реплика'}]
  assert.match(clipCaptions(vtt(cues),1,2).toString(),/00:00:00.000 --> 00:00:00.500/)
  const recipe={kind:'clip',start:0,end:2,options:{aspect:'vertical',intro:'Анонс',title:'Природа',segments:[{start:0,end:1},{start:2,end:3}],cues}}
  assert.equal((await post(base,recipe,other)).statusCode,403)
  const palette={palette:'#184a29',paletteText:'#faf0dc',videoIntro:'Regional park'}
  await pool.query("INSERT INTO editorial_settings(org_id,kind,scope,revision,value,changed_by) VALUES('parks','profile','',1,$1,$2)",[JSON.stringify(palette),actor])
  const job=await post(base,recipe)
  assert.equal(job.statusCode,202,job.body)
  const {options:brandOptions}=(await pool.query('SELECT options FROM video_exports WHERE id=$1',[job.json().id])).rows[0]
  assert.equal(brandOptions.background,palette.palette)
  assert.equal(brandOptions.textColor,palette.paletteText)

  assert.equal(job.statusCode,202,job.body);assert.equal((await post(base,recipe)).json().id,job.json().id)
  await pool.query("UPDATE memberships SET role='viewer' WHERE user_id=$1",[actor])
  assert.ok(await processNextVideo(pool,dir))
  assert.equal((await pool.query('SELECT state FROM video_exports WHERE id=$1',[job.json().id])).rows[0].state,'failed')
  await pool.query("UPDATE memberships SET role='editor' WHERE user_id=$1",[actor])
  assert.equal((await post(base,recipe)).json().state,'queued')
  assert.ok(await processNextVideo(pool,dir))
  const saved=await post(base+'/'+job.json().id+'/attach',{})
  assert.equal(saved.statusCode,200,saved.body);assert.equal(saved.json().state,'quarantine')
  assert.equal((await post(base+'/'+job.json().id+'/attach',{})).json().id,saved.json().id)
  const {stdout}=await run('ffprobe',['-v','error','-show_entries','stream=width,height,codec_type:format=duration','-of','json',join(dir,saved.json().id)])
  const info=JSON.parse(stdout);assert.deepEqual([info.streams[0].width,info.streams[0].height],[540,960]);assert.ok(Number(info.format.duration)>=3.9)
})
