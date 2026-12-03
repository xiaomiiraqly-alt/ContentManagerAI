import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import EmbeddedPostgres from 'embedded-postgres'
import Fastify from 'fastify'
import {drizzle} from 'drizzle-orm/node-postgres'
import {testDatabasePool} from './test-database-pool.mjs'
import {editorialMigration} from './editorial-migration-fixture.mjs'
import {registerEditorialCatalog,productionContext,checkRubricRelease} from '../server/editorial-catalog.mjs'
import {adaptationChanges,versionWarnings,inheritedRules} from '../src/editorial-fields.js'

test('проверяет изменения цифр и цитат, обязательные поля, накопление правил',()=>{
 assert.deepEqual(adaptationChanges('2 тура «Весна»',{vk:'12 туров «Зима»'}),[{channel:'vk',missing:['2','«Весна»'],added:['12']}])
 assert.equal(adaptationChanges('12.10 и 25',{max:'25, дата 12.10'}).length,0)
 const r=inheritedRules([['organization',{policy:'Правило',formatting:'Текст'}],['channel',{policy:'Факты',formatting:'Карточка'}]])
 assert.equal(r.values.policy,'Правило\nФакты');assert.equal(r.conflicts.length,1)
 assert.equal(versionWarnings({},'vk','{текст}',[],{hashtags:'#метка'},{}).length,2)
})

test('миграция сохраняет черновики и настройки, каталог изолирован, откаты добавляют версии',async t=>{
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r))
 const port=socket.address().port;await new Promise(r=>socket.close(r))
 const directory=await mkdtemp(join(tmpdir(),'cm-catalog-')),password=randomUUID()
 const pg=new EmbeddedPostgres({databaseDir:join(directory,'db'),port,user:'postgres',password,persistent:false,initdbFlags:['--encoding=UTF8']})
 await pg.initialise();await pg.start()
 const {pool,closePool}=testDatabasePool({host:'127.0.0.1',port,user:'postgres',password,database:'postgres'})
 const app=Fastify(),db=drizzle(pool)
 t.after(async()=>{await app.close();await closePool();await pg.stop();await rm(directory,{force:true,recursive:true})})
 const migrate=async version=>pool.query(await readFile(new URL('../server/'+version+'.sql',import.meta.url),'utf8'))
 for(const v of ['001','006','007','008','082'])await migrate(v)
 await editorialMigration(pool,['memberships'])
 const id=randomUUID(),admin=randomUUID(),other=randomUUID()
 await pool.query("INSERT INTO materials(id,org_id,title,body) VALUES($1,'parks','Тема','До миграции')",[id])
 await migrate('088');await migrate('110')
 await pool.query("INSERT INTO users(id,login,hash) VALUES($1,'admin','x'),($2,'other','x')",[admin,other])
 await pool.query("INSERT INTO memberships VALUES($1,'parks','admin'),($2,'ministry','editor')",[admin,other])
 const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})}
 registerEditorialCatalog(app,db,async req=>({id:req.headers.actor}),fail,async(db,actor,input)=>{
   assert.equal(input.allowExternal,false)
   return {status:200,data:{text:JSON.stringify({'Повод':'Встреча в парке','Пожелания':'Добавленное моделью пожелание'})}}
 })
 const base='/api/organizations/parks/editorial-catalog'
 const call=(url,method='GET',payload,actor=admin)=>app.inject({method,url,payload,headers:{actor}})
 assert.equal((await call(base)).json().structures.length,18)
 const catalog=await pool.query("SELECT org_id,count(*)::int AS n FROM editorial_rubrics WHERE name NOT IN ('Новости','Экопросвещение','ООПТ','Фотодневник','Маршруты','Дайджест','Люди и природа') GROUP BY org_id")
 assert.deepEqual(Object.fromEntries(catalog.rows.map(r=>[r.org_id,r.n])),{parks:28,ministry:26})
 assert.equal((await call(base,'GET',undefined,other)).statusCode,403)
 const ideaApi='/api/organizations/parks/ideas'
 const idea={id:randomUUID(),revision:0,title:'Новая тема',description:'Исходные сведения',rubric:'Новости',stage:'research',platforms:['vk','telegram'],format:'Фотоотчёт',priority:'Высокий',origin:'Редактор',season:'Весна'}
 assert.equal((await call(ideaApi,'PUT',idea)).statusCode,200)
 const draftId=randomUUID(),derivative=ideaApi+'/'+idea.id+'/material'
 assert.equal((await call(derivative,'POST',{id:draftId,revision:1})).json().id,draftId)
 assert.equal((await call(derivative,'POST',{id:draftId,revision:1})).json().id,draftId)
 assert.equal((await call(ideaApi,'PUT',{...idea,revision:1,stage:'archived'})).statusCode,200)
 assert.equal((await call(derivative,'POST',{id:randomUUID(),revision:2})).statusCode,409)
 assert.equal((await call(ideaApi)).json().items.find(i=>i.id===idea.id).materials.length,1)
 const filled=await call(base+'/structure-fill','POST',{title:'Открытие',structure:'Поздравление',category:'Новости',platform:'vk',source:'Встреча в парке прошла в июне.'})
 assert.equal(filled.statusCode,200);assert.deepEqual(filled.json().answers,{'Повод':'Встреча в парке'})
 await pool.query("INSERT INTO channel_templates(org_id,platform,scope,layout,tag) VALUES('parks','vk','','{текст}','')")
 await pool.query("UPDATE channel_templates SET layout='{текст} {тег}',revision=2 WHERE org_id='parks' AND platform='vk'")
 assert.deepEqual((await call(base+'/layouts?platform=vk')).json().map(r=>r.revision),[2,1])

 assert.equal((await call(base+'?kind=profile','PUT',{revision:0,value:{audience:'Туристы'}})).statusCode,200)
 assert.equal((await call(base+'?kind=profile','PUT',{revision:0,value:{audience:'X'}})).statusCode,409)
 assert.match(await productionContext(db,'parks','Новости',['vk']),/Туристы/)
 assert.equal((await call(base+'?kind=layer&scope=workspace','PUT',{revision:0,value:{policy:'x'}})).statusCode,403)
 await pool.query("UPDATE editorial_rubrics SET details='{\"facts\":\"1\"}' WHERE org_id='parks' AND name='Новости'")
 await assert.rejects(checkRubricRelease(db,'parks',{tag:'Новости',platforms:['vk']},'approve',fail),/факты/)
 await pool.query("UPDATE materials SET body='После миграции',revision=revision+1 WHERE id=$1",[id])
 const history='/api/posts/'+id+'/text-editions'
 assert.deepEqual((await call(history)).json().map(r=>r.snapshot.body),['После миграции','До миграции'])
 assert.equal((await call(history,'GET',undefined,other)).statusCode,404)
})
