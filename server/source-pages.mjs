import {createHash,randomUUID} from 'node:crypto'
import sax from 'sax'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {readPublicHttps} from './read-public-feed.mjs'

const digest=value=>createHash('sha256').update(value).digest('hex')
const excluded=new Set(['head','script','style','template','noscript','nav','footer','svg','iframe','form'])
const blocks=new Set(['p','h1','h2','h3','h4','h5','h6','li','section','div','br','article','main','tr','blockquote','pre'])
function rejected(message){return Object.assign(new Error(message),{statusCode:422})}
function clean(text){return text.replace(/[\t\f\v \u00a0]+/g,' ').replace(/ *\n[\s\n]*/g,'\n').trim()}

export function extractSourcePage({raw,contentType}){
  const media=contentType.split(';')[0].trim().toLowerCase()
  if(!['text/plain','text/html','application/xhtml+xml'].includes(media))throw rejected('Для чтения доступна страница HTML или обычный текст.')
  const charset=/charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    ((media!=='text/plain' && /<meta\b[^>]{0,300}?charset\s*=\s*["']?([\w-]+)/i.exec(raw.subarray(0,4096).toString('latin1'))?.[1]) || 'utf-8')
  let source
  try{source=new TextDecoder(charset,{fatal:true}).decode(raw)}catch{throw rejected('Кодировка текста источника не поддерживается.')}
  let title='',text
  if(media==='text/plain')text=clean(source.replace(/\r\n?/g,'\n'))
  else{
    const parser=sax.parser(false,{lowercase:true}),all=[],article=[]
    const stack=[]
    let hidden=0,main=0,inTitle=0
    function add(value){if(!hidden){all.push(value);if(main)article.push(value)}}
    parser.onopentag=node=>{
      const tag=node.name,hide=excluded.has(tag) || 'hidden' in node.attributes || node.attributes['aria-hidden']==='true'
      const primary=tag==='main'||tag==='article'||node.attributes.role==='main'
      stack.push({hide,primary,tag})
      if(hide)hidden++
      if(primary)main++
      if(tag==='title')inTitle++
      if(blocks.has(tag))add('\n')
    }
    parser.onclosetag=()=>{
      const frame=stack.pop()
      if(!frame)return
      if(blocks.has(frame.tag))add('\n')
      if(frame.hide)hidden--
      if(frame.primary)main--
      if(frame.tag==='title')inTitle--
    }
    parser.ontext=value=>{
      if(inTitle){title+=value;return}
      add(value.replace(/\s+/gu,' '))
    }
    try{parser.write(source).close()}catch{throw rejected('Не удалось извлечь текст страницы.')}
    text=clean(article.join(''))||clean(all.join(''))
    title=clean(title).slice(0,500)
  }
  if(!text || text.includes('\u0000'))throw rejected('На странице нет доступного текста.')
  return {title,text,media,hash:digest(raw),textHash:digest(JSON.stringify([title,text]))}
}

const projection=sql`SELECT s.id,s.url,c.title,c.body AS text,s.fetched_at AS "fetchedAt",c.text_hash AS hash,
  old.text_hash AS "previousHash",coalesce(c.text_hash<>old.text_hash,false) AS changed
  FROM source_page_snapshots s JOIN source_page_contents c ON (c.org_id,c.hash)=(s.org_id,s.hash)
  LEFT JOIN source_page_snapshots prev ON prev.id=s.previous_id
  LEFT JOIN source_page_contents old ON (old.org_id,old.hash)=(prev.org_id,prev.hash)`

export function registerSourcePages(app,db,user,fail,read=readPublicHttps){
  const path='/api/organizations/:id/source-pages'
  async function access(tx,org,actor,write,lock=false){
    const row=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.org_id=${org} AND u.id=${actor.id} AND NOT u.disabled ${lock?sql`FOR SHARE OF m,u`:sql``}`)).rows[0]
    if(!row || (write && !['editor','admin','approver'].includes(row.role)))fail(403,'Недостаточно прав для работы с источником.')
  }
  app.get(path+'/:snapshot',async req=>{
    const actor=await user(req),org=z.string().parse(req.params.id),id=z.uuid().parse(req.params.snapshot)
    await access(db,org,actor,false)
    const result=(await db.execute(sql`${projection} WHERE s.org_id=${org} AND s.id=${id}`)).rows[0]
    if(!result)fail(404,'Снимок источника недоступен.')
    return result
  })
  app.get(path+'/:snapshot/original',async(req,res)=>{
    const actor=await user(req),org=z.string().parse(req.params.id),id=z.uuid().parse(req.params.snapshot)
    await access(db,org,actor,false)
    const row=(await db.execute(sql`SELECT c.raw FROM source_page_snapshots s JOIN source_page_contents c
      ON (c.org_id,c.hash)=(s.org_id,s.hash) WHERE s.org_id=${org} AND s.id=${id}`)).rows[0]
    if(!row)fail(404,'Снимок источника недоступен.')
    return res.type('application/octet-stream').header('X-Content-Type-Options','nosniff')
      .header('Cache-Control','private, no-store').header('Content-Disposition','attachment; filename="source-'+id+'.txt"').send(row.raw)
  })
  app.post(path,{bodyLimit:8000},async req=>{
    const actor=await user(req),org=z.string().parse(req.params.id)
    const {url,allowExternal}=z.strictObject({url:z.url({protocol:/^https$/}).max(2048),allowExternal:z.boolean()}).parse(req.body)
    await access(db,org,actor,true)
    if(!allowExternal)fail(403,'Подтвердите обращение к сайту первоисточника.')
    const allowed=await db.execute(sql`SELECT 1 WHERE EXISTS(SELECT 1 FROM source_page_snapshots WHERE org_id=${org} AND url=${url})
      OR EXISTS(SELECT 1 FROM ai_result_cache WHERE org_id=${org} AND actor_id=${actor.id}
      AND (result->'results') @> ${JSON.stringify([{url}])}::jsonb AND result->>'kind'='source-search')
      OR EXISTS(SELECT 1 FROM deferred_editor_ai WHERE org_id=${org} AND actor_id=${actor.id}
        AND state='done' AND payload->>'action'='search' AND result->'results' @> ${JSON.stringify([{url}])}::jsonb)`)
    if(!allowed.rowCount)fail(404,'Ссылка отсутствует в доступных результатах поиска.')
    return db.transaction(async tx=>{
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${org}),hashtext(${url}))`)
      await access(tx,org,actor,true)
      if(!(await tx.execute(sql`SELECT 1 FROM restore_delivery_guard WHERE singleton AND recovery_id IS NULL FOR SHARE`)).rowCount)
        fail(409,'Внешний доступ приостановлен на восстановленной копии.')
      const page=await read(url,{accept:'text/html, application/xhtml+xml, text/plain'})
      const extracted=extractSourcePage(page)
      await access(tx,org,actor,true,true)
      await tx.execute(sql`INSERT INTO source_page_contents(org_id,hash,text_hash,raw,media_type,title,body)
        VALUES(${org},${extracted.hash},${extracted.textHash},${page.raw},${extracted.media},${extracted.title},${extracted.text})
        ON CONFLICT(org_id,hash) DO NOTHING`)
      const id=randomUUID()
      await tx.execute(sql`INSERT INTO source_page_snapshots(id,org_id,url,hash,fetched_by,previous_id)
        VALUES(${id},${org},${url},${extracted.hash},${actor.id},
          (SELECT id FROM source_page_snapshots WHERE org_id=${org} AND url=${url} ORDER BY fetched_at DESC,id LIMIT 1))`)
      return (await tx.execute(sql`${projection} WHERE s.id=${id}`)).rows[0]
    })
  })
}
