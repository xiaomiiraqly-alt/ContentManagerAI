import {createHash,randomUUID} from 'node:crypto'
import sax from 'sax'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

function invalid(message){throw Object.assign(new Error(message),{statusCode:422})}
function httpUrl(value,base){
  try{
    if(!value?.trim())return null
    const url=new URL(value.trim(),base)
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null
    url.hash=''
    return url.href.length<=2048?url.href:null
  }catch{return null}
}
const maxBytes=1024*1024

function excerptText(value){
  if(!value)return ''
  // Some publishers wrap an HTML fragment inside CDATA or escaped XML.
  return value.replace(/<!--[\s\S]*?-->/g,' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<\/?[a-z][^<>]*>/gi,' ')
    .replace(/&(amp|quot|apos|nbsp|lt|gt|#\d{1,7}|#x[\da-f]{1,6});/gi,(entity,name)=>{
      const named={amp:'&',quot:'"',apos:"'",nbsp:' ',lt:'<',gt:'>'}
      const key=name.toLowerCase()
      if(key in named)return named[key]
      const code=key.startsWith('#x')?parseInt(key.slice(2),16):Number(key.slice(1))
      return code>0 && code<=0x10ffff && !(code>=0xd800 && code<=0xdfff)?String.fromCodePoint(code):' '
    }).replace(/[\u0000-\u001f\u007f\s]+/g,' ').trim().slice(0,3500)
}

export function parseFeed(xml,feedUrl){
  if(typeof xml!=='string'||Buffer.byteLength(xml)>maxBytes)invalid('Максимальный размер файла — 1 МБ')
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))invalid('DTD и объявления сущностей не поддерживаются')
  const feed=httpUrl(feedUrl)
  if(!feed)invalid('Введите полный адрес RSS или Atom')
  const items=[],stack=[]
  let root,entry,field,skipped=0,seen=0
  const parser=sax.parser(true,{xmlns:true,strictEntities:true})
  parser.onopentag=node=>{
    const name=node.local.toLowerCase(),attr=key=>node.attributes[key]?.value
    if(stack.length>=48)invalid('Слишком много вложенных элементов')
    const base=attr('xml:base')?httpUrl(attr('xml:base'),stack.at(-1)?.base||feed):stack.at(-1)?.base||feed
    stack.push({name,base})
    if(stack.length===1){
      root=name
      if(!['feed','rss','rdf'].includes(root))invalid('Нужен файл RSS или Atom')
    }
    const parent=stack.at(-2)?.name
    if(!entry && ((name==='item'&&((root==='rss'&&parent==='channel')||(root==='rdf'&&stack.length===2)))||(name==='entry'&&root==='feed'&&stack.length===2))){
      if(++seen>500)invalid('За один импорт можно обработать до 500 записей')
      entry={depth:stack.length};return
    }
    if(field && ['p','br','li','div'].includes(name))field.text+=' '
    if(!entry || stack.length!==entry.depth+1)return
    if(name==='link' && root==='feed' && (!attr('rel')||attr('rel')==='alternate')){
      const url=httpUrl(attr('href'),base)
      if(url&&!entry.url)entry.url=url
    }
    if(['title','guid','id','pubdate','published','updated','date','link','description','summary','content','encoded'].includes(name)){
      field={name,text:'',depth:stack.length,base}
    }
  }
  parser.ontext=parser.oncdata=text=>{if(field)field.text+=text}
  parser.onclosetag=()=>{
    if(field && stack.length===field.depth){
      const value=field.text.trim()
      if(field.name==='link' && root!=='feed')entry.url=httpUrl(value,field.base)||entry.url
      else if(value&&!entry[field.name])entry[field.name]=value
      field=null
    }
    if(entry && stack.length===entry.depth){
      const link=entry.url||httpUrl(entry.guid)
      if(link && entry.title){
        const date=Date.parse(entry.published||entry.pubdate||entry.date||entry.updated||'')
        const identity=entry.guid||entry.id||link
        items.push({key:createHash('sha256').update(identity).digest('hex'),url:link,
          excerpt:excerptText(entry.summary)||excerptText(entry.description)||excerptText(entry.content)||excerptText(entry.encoded),
          title:entry.title.replace(/\s+/g,' ').slice(0,180),publishedAt:Number.isFinite(date)?new Date(date).toISOString():null})
      }else skipped++
      entry=null
    }
    stack.pop()
  }
  parser.onerror=()=>invalid('Некорректный XML ленты')
  parser.write(xml).close()
  if(!root)invalid('Файл ленты пуст')
  return {feed,items,skipped}
}

export async function storeFeedItems(tx,org,actor,feed,{items,skipped}){
    const source=(await tx.execute(sql`SELECT enabled AND automation_allowed('monitoring',org_id,channel_id) AS enabled FROM feed_sources WHERE org_id=${org} AND url=${feed} FOR UPDATE`)).rows[0]
    if(!source?.enabled)throw Object.assign(new Error('Источник отключён или недоступен. Проверьте каталог.'),{statusCode:409})
    let added=0
    for(const entry of items.sort((a,b)=>a.url<b.url?-1:a.url>b.url?1:0)){
      const result=await tx.execute(sql`INSERT INTO feed_candidates(id,org_id,feed_url,entry_key,article_url,title,source_excerpt,published_at,imported_by)
        VALUES(${randomUUID()},${org},${feed},${entry.key},${entry.url},${entry.title},${entry.excerpt},${entry.publishedAt},${actor})
        ON CONFLICT DO NOTHING RETURNING id`)
      added+=result.rowCount
    }
    return {added,duplicates:items.length-added,skipped}
  }

export function registerFeedMonitor(app,db,user,fail,readFeed=async url=>(await import('./read-public-feed.mjs')).readPublicFeed(url)){
  const base='/api/organizations/:id/feed-candidates'
  const decision=z.enum(['pending','accepted','dismissed'])
  async function access(tx,req,write,actor){
    const result=await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${req.params.id} AND user_id=${actor.id} FOR SHARE`)
    if(!result.rowCount || (write&&!['editor','admin','approver'].includes(result.rows[0].role)))fail(403,'Недостаточно прав для мониторинга')
    return actor
  }
  async function write(req,operation){
    const actor=await user(req)
    return db.transaction(async tx=>{
      await access(tx,req,true,actor)
      return operation(tx,actor)
    })
  }
  const sourceFields=z.object({title:z.string().trim().min(1).max(240),group:z.string().trim().max(120).default('')})
  app.get(base+'/sources',async req=>{
    const actor=await access(db,req,false,await user(req))
    const result=await db.execute(sql`SELECT s.id,s.url,s.title,s.group_name,s.enabled,s.revision,s.channel_id,s.poll_minutes,s.poll_checked_at,s.poll_result FROM feed_sources s
      JOIN memberships m ON m.org_id=s.org_id AND m.user_id=${actor.id} WHERE s.org_id=${req.params.id} ORDER BY s.group_name,s.title,s.id`)
    return result.rows
  })
  app.get(base+'/channels',async req=>{
    const actor=await access(db,req,false,await user(req))
    return (await db.execute(sql`SELECT c.id,c.platform FROM channels c JOIN memberships m ON m.org_id=c.org_id AND m.user_id=${actor.id} WHERE c.org_id=${req.params.id} ORDER BY c.platform`)).rows
  })
  app.post(base+'/sources',async req=>write(req,async tx=>{
    const input=sourceFields.extend({url:z.string().max(2048)}).parse(req.body),url=httpUrl(input.url)
    if(!url)fail(422,'Введите полный адрес источника')
    const row=await tx.execute(sql`INSERT INTO feed_sources(id,org_id,url,title,group_name)
      VALUES(${randomUUID()},${req.params.id},${url},${input.title},${input.group})
      ON CONFLICT(org_id,url) DO NOTHING RETURNING id`)
    if(!row.rowCount)fail(409,'Источник с этим адресом уже существует')
    return row.rows[0]
  }))
  app.patch(base+'/sources/:source',async req=>write(req,async (tx,actor)=>{
    const id=z.uuid().parse(req.params.source)
    const input=sourceFields.extend({enabled:z.boolean(),channel:z.string().max(200).nullable().optional(),pollMinutes:z.coerce.number().int().refine(n=>[0,15,60,360,1440].includes(n)).optional(),revision:z.number().int().positive()}).parse(req.body)
    if(input.channel && !(await tx.execute(sql`SELECT 1 FROM channels WHERE id=${input.channel} AND org_id=${req.params.id}`)).rowCount)fail(422,'Канал недоступен учреждению')
    const row=await tx.execute(sql`UPDATE feed_sources SET channel_id=CASE WHEN ${input.channel!==undefined} THEN ${input.channel||null} ELSE channel_id END,title=${input.title},group_name=${input.group},enabled=${input.enabled},poll_minutes=coalesce(${input.pollMinutes??null},poll_minutes),poll_actor=CASE WHEN ${input.pollMinutes!==undefined} THEN ${actor.id}::uuid ELSE poll_actor END,next_poll_at=now(),revision=revision+1
      WHERE org_id=${req.params.id} AND id=${id} AND revision=${input.revision} RETURNING id,revision`)
    if(!row.rowCount)fail(409,'Источник изменён или недоступен. Обновите список.')
    return row.rows[0]
  }))
  app.get(base,async req=>{
    const actor=await access(db,req,false,await user(req))
    const q=z.object({decision:decision.default('pending'),page:z.coerce.number().int().min(0).max(1000000).default(0)}).parse(req.query)
    const found=await db.execute(sql`SELECT c.id,c.title,c.source_excerpt,c.feed_url,c.article_url,c.research_sources,c.discovered_at,c.published_at,c.decision,c.material_id
      FROM feed_candidates c JOIN memberships m ON m.org_id=c.org_id AND m.user_id=${actor.id}
      WHERE c.org_id=${req.params.id} AND c.decision=${q.decision} ORDER BY c.discovered_at DESC,c.id LIMIT 31 OFFSET ${q.page*30}`)
    return {rows:found.rows.slice(0,30),hasMore:found.rows.length>30}
  })
  app.post(base+'/import',{bodyLimit:7*maxBytes},async req=>write(req,async (tx,actor)=>{
    const {url,xml}=z.object({url:z.string().max(2048),xml:z.string().max(maxBytes)}).parse(req.body)
    const feed=httpUrl(url)
    if(!feed)fail(422,'Введите полный адрес RSS или Atom')
    await tx.execute(sql`INSERT INTO feed_sources(id,org_id,url,title) VALUES(${randomUUID()},${req.params.id},${feed},${new URL(feed).hostname})
      ON CONFLICT(org_id,url) DO NOTHING`)
    return storeFeedItems(tx,req.params.id,actor.id,feed,parseFeed(xml,feed))
  }))
  app.post(base+'/sources/:source/articles',async req=>write(req,async(tx,actor)=>{
    const id=z.uuid().parse(req.params.source)
    const entry=z.strictObject({url:z.string().trim().min(1).max(2048),title:z.string().trim().min(1).max(180),
      excerpt:z.string().trim().min(1).max(3500),publicationDate:z.iso.date().optional()}).parse(req.body)
    const url=httpUrl(entry.url)
    if(!url)fail(422,'Введите полный адрес публикации')
    const source=(await tx.execute(sql`SELECT url FROM feed_sources WHERE org_id=${req.params.id} AND id=${id} FOR UPDATE`)).rows[0]
    if(!source)fail(404,'Источник недоступен')
    return storeFeedItems(tx,req.params.id,actor.id,source.url,{items:[{
      url,title:entry.title,excerpt:entry.excerpt,key:createHash('sha256').update(url).digest('hex'),
      publishedAt:entry.publicationDate?entry.publicationDate+'T00:00:00+03:00':null
    }],skipped:0})
  }))
  app.post(base+'/sources/:source/refresh',async req=>{
    const sourceId=z.uuid().parse(req.params.source)
    const actor=await access(db,req,true,await user(req))
    const source=(await db.execute(sql`SELECT s.url,s.enabled FROM feed_sources s JOIN memberships m ON m.org_id=s.org_id AND m.user_id=${actor.id}
      WHERE s.org_id=${req.params.id} AND s.id=${sourceId}`)).rows[0]
    if(!source?.enabled)fail(409,'Источник отключён или недоступен')
    if(!source.url.startsWith('https://'))fail(422,'Для сетевого чтения нужен адрес HTTPS')
    if(!(await db.execute(sql`SELECT automation_allowed('monitoring',org_id,channel_id) AS ok FROM feed_sources WHERE id=${sourceId} AND org_id=${req.params.id}`)).rows[0].ok)fail(409,'Мониторинг выключен')
    if(req.body?.background===true)return write(req,async(tx,currentActor)=>{
      const change=await tx.execute(sql`UPDATE feed_sources SET poll_requested=true,poll_actor=${currentActor.id},next_poll_at=now(),
        poll_state=CASE WHEN poll_lease IS NULL THEN 'queued' ELSE poll_state END
        WHERE id=${sourceId} AND org_id=${req.params.id} AND enabled RETURNING id`)
      if(!change.rowCount)fail(409,'Источник отключён или недоступен')
      return {id:sourceId,deferred:true}
    })
    const xml=await readFeed(source.url)
    return write(req,(tx,currentActor)=>storeFeedItems(tx,req.params.id,currentActor.id,source.url,parseFeed(xml,source.url)))
  })
  app.post(base+'/:candidate/research',async req=>write(req,async tx=>{
    const id=z.uuid().parse(req.params.candidate)
    const input=z.object({url:z.string().max(2048),excerpt:z.string().trim().min(1).max(3500),date:z.iso.date()}).parse(req.body)
    const url=httpUrl(input.url)
    if(!url)fail(422,'Введите полный адрес публикации')
    const row=(await tx.execute(sql`SELECT research_sources,decision FROM feed_candidates WHERE id=${id} AND org_id=${req.params.id} FOR UPDATE`)).rows[0]
    if(row?.decision!=='pending')fail(409,'Кандидат недоступен для исследования')
    const sources=row.research_sources.filter(source=>source.url!==url)
    if(sources.length>=20)fail(422,'Можно сохранить до 20 дополнительных источников')
    sources.push({...input,url,id:randomUUID()})
    await tx.execute(sql`UPDATE feed_candidates SET research_revision=research_revision+1,research_sources=${JSON.stringify(sources)}::jsonb WHERE id=${id}`)
    return {sources}
  }))
  app.post(base+'/:candidate/review',async req=>write(req,async (tx,actor)=>{
    const id=z.uuid().parse(req.params.candidate)
    const input=z.object({decision:z.enum(['accepted','dismissed']),publicationDate:z.iso.date().optional(),
      title:z.string().trim().min(1).max(180).optional(),editorialBrief:z.string().trim().max(4000).optional()}).parse(req.body)
    const row=(await tx.execute(sql`SELECT * FROM feed_candidates WHERE org_id=${req.params.id} AND id=${id} FOR UPDATE`)).rows[0]
    if(!row)fail(404,'Кандидат недоступен')
    if(row.decision===input.decision)return {material:row.material_id}
    if(row.decision!=='pending')fail(409,'Решение уже принято')
    let material=null
    if(input.decision==='accepted'){
      const date=row.published_at?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date(row.published_at)):input.publicationDate
      if(!date)fail(422,'Укажите проверенную дату публикации первоисточника')
      const channel=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${req.params.id} ORDER BY (platform='telegram') DESC,platform LIMIT 1`)).rows[0]
      if(!channel)fail(409,'Для учреждения не настроены площадки')
      material=randomUUID()
      const title=input.title??row.title
      const content={organization:req.params.id,title,editorialBrief:input.editorialBrief??'',body:'',date:'',time:'',status:'draft',platforms:[channel.platform],sources:[{id:randomUUID(),date,url:row.article_url,excerpt:row.source_excerpt||row.title},...row.research_sources.filter(source=>source.url!==row.article_url)]}
      await tx.execute(sql`INSERT INTO materials(id,org_id,title,content) VALUES(${material},${req.params.id},${title},${JSON.stringify(content)}::jsonb)`)
    }
    await tx.execute(sql`UPDATE feed_candidates SET decision=${input.decision},material_id=${material},reviewed_by=${actor.id},reviewed_at=now() WHERE id=${id}`)
    return {material}
  }))
}

