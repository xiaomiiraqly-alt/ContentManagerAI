import {effectivePlatformFiles} from '../src/editor-data.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:net'
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import sharp from 'sharp'
import Fastify from 'fastify'
import {testDatabasePool} from './test-database-pool.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {registerPhotoVariants} from '../server/photo-variants.mjs'

test('сервер сохраняет одну копию для площадки и наследует атрибуцию без подтверждения',async t=>{
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const {port}=socket.address()
  await new Promise(resolve=>socket.close(resolve))
  const password=randomUUID()
  const directory=await mkdtemp(join(tmpdir(),'cm-photo-credits-'))
  const pg=new EmbeddedPostgres({databaseDir:join(directory,'db'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
  await pg.initialise()
  await pg.start()
  const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
  const db=drizzle(pool),app=Fastify()
  t.after(async()=>{await app.close();await closePool();await pg.stop()})
  const migrate=async version=>pool.query(await readFile(new URL('../server/'+version+'.sql',import.meta.url),'utf8'))
  await migrate('001')
  await pool.query("CREATE TABLE assets(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,name text NOT NULL,bytes int NOT NULL,state text NOT NULL DEFAULT 'quarantine')")
  for(const version of ['004','067','068','069','091'])await migrate(version)
  const actors={}
  for(const [role,org] of [['editor','parks'],['viewer','parks'],['outsider','ministry']]){
    const id=randomUUID()
    actors[role]=id
    await pool.query('INSERT INTO users(id,login,hash) VALUES($1,$2,$3)',[id,role,'fixture'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)',[id,org,role==='outsider'?'admin':role])
  }
  const bytes=await sharp({create:{width:24,height:16,channels:3,background:'#345678'}}).png().toBuffer()
  const hash=createHash('sha256').update(bytes).digest('hex')
  const root=join(directory,'files')
  await mkdir(root)
  const clean=randomUUID(),quarantine=randomUUID(),mismatch=randomUUID()
  for(const [id,state,sha] of [[clean,'clean',hash],[quarantine,'quarantine',hash],[mismatch,'clean','1'.repeat(64)]]){
    await pool.query("INSERT INTO assets(id,org_id,name,bytes,state,sha256) VALUES($1,'parks','Поле.png',$2,$3,$4)",[id,bytes.length,state,sha])
    await writeFile(join(root,id),bytes)
  }
  await pool.query("INSERT INTO asset_rights_versions(asset_id,revision,author,source,terms,verified,updated_by) VALUES($1,1,'Редактор архива','Фотоархив','Подтверждённое разрешение',true,$2)",[clean,actors.editor])
  const initialRights=(await pool.query('SELECT * FROM asset_rights_versions')).rows

  const {editor,viewer,outsider}=actors
  const settings={width:100,height:100,fit:'cover',position:'centre',format:'webp',quality:85}
  registerPhotoVariants(app,db,async req=>({id:req.headers.actor}), (statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})},{root})
  const req=(url,method='GET',payload,actor=editor)=>app.inject({method,url,headers:{actor},payload})
  const base='/api/assets/'+clean+'/photo-variants'
  await pool.query("INSERT INTO asset_rights_versions(asset_id,revision,author,source,source_date,terms,verified,updated_by) VALUES($1,1,'Автор','Архив',NULL,'По согласованию',true,$2) ON CONFLICT DO NOTHING",[clean,editor])
  const [a,b]=await Promise.all([req(base,'POST',settings),req(base,'POST',settings)])
  assert.equal(a.statusCode,200,a.body)
  assert.equal(b.statusCode,200,b.body)
  const variant=a.json().id
  assert.equal(variant,b.json().id)
  assert.deepEqual([a.json().fromCache,b.json().fromCache].sort(),[false,true])
  assert.equal((await req(base,'POST',settings,viewer)).statusCode,403)
  assert.equal((await req(base,'POST',settings,outsider)).statusCode,404)
  const download=base+'/'+variant+'/download'
  const downloaded=await req(download)
  assert.equal(downloaded.statusCode,200)
  assert.match(downloaded.headers['content-type'],/^image\/webp/)
  const output=downloaded.rawPayload
  const meta=await sharp(output).metadata()
  assert.deepEqual([meta.width,meta.height,meta.format],[100,100,'webp'])
  assert.deepEqual(await readFile(join(root,clean)),bytes)
  const attach=()=>req(base+'/'+variant+'/attach','POST',{channel:'telegram'})
  const [first,second]=await Promise.all([attach(),attach()])
  assert.equal(first.statusCode,200,first.body)
  assert.deepEqual(first.json(),second.json())
  const id=first.json().id
  assert.deepEqual(await readFile(join(root,id)),output)
  assert.deepEqual((await req('/api/assets/'+id+'/photo-preview')).rawPayload,output)
  const rights=(await pool.query('SELECT author,verified FROM asset_rights_versions WHERE asset_id=$1',[id])).rows[0]
  assert.ok(rights.author);assert.equal(rights.verified,false)
  const post={imageAssetId:clean,channelFiles:{telegram:[{id,variantOf:clean}]}}
  assert.deepEqual(effectivePlatformFiles(post,'telegram').map(f=>f.id),[id])
  assert.deepEqual(effectivePlatformFiles(post,'vk').map(f=>f.id),[clean])
  await writeFile(join(root,id),Buffer.alloc(output.length))
  assert.equal((await attach()).statusCode,409)
  await writeFile(join(root,id),output)
  assert.equal((await attach()).json().id,id)
  await pool.query("UPDATE assets SET state='quarantine' WHERE id=$1",[clean])
  assert.equal((await req(download)).statusCode,409)
  assert.equal((await req('/api/assets/'+id+'/photo-preview')).statusCode,409)
})
