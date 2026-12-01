import {randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerInteragencyReview(app,db,user,fail){
  const review=z.strictObject({decision:z.enum(['accept','decline']),title:z.string().trim().min(1).max(180).optional(),
    body:z.string().min(1).max(30000).refine(text=>Boolean(text.trim())).optional()})
  app.post('/api/organizations/:id/transfers/:transfer/review',async req=>{
    const actor=await user(req),org=req.params.id,transfer=z.uuid().parse(req.params.transfer)
    const input=review.safeParse(req.body)
    if(!input.success)fail(422,'Проверьте решение, заголовок и текст материала')
    const {decision,title,body}=input.data
    return db.transaction(async tx=>{
      const permission=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.user_id=${actor.id} AND m.org_id=${org} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
      if(!['editor','approver','admin'].includes(permission?.role))fail(403,'Требуются права редактора принимающего учреждения')
      const row=(await tx.execute(sql`SELECT * FROM interagency_transfers WHERE id=${transfer} AND target_org=${org} FOR UPDATE`)).rows[0]
      if(!row)fail(404,'Предложение не найдено у принимающего учреждения')
      if(row.status!=='offered'){
        if(row.status==='accepted'&&decision==='accept'){
          if(!row.target_material_id)fail(410,'Принятый ранее материал удалён')
          return {id:row.target_material_id,status:'accepted'}
        }
        if(row.status==='rejected'&&decision==='decline')return {id:null,status:'declined'}
        fail(409,'По предложению уже принято другое решение')
      }
      if(decision==='decline'){
        await tx.execute(sql`UPDATE interagency_transfers SET status='rejected',decided_by=${actor.id},decided_at=now() WHERE id=${transfer}`)
        return {id:null,status:'declined'}
      }
      const source=row.snapshot
      if(row.mode==='exact'&&(title!==undefined||body!==undefined))fail(422,'Для изменения текста нужен режим адаптации')
      if(row.mode==='independent'&&!body)fail(422,'Введите самостоятельный текст принимающего учреждения')
      const available=await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org} AND platform IN
        (SELECT jsonb_array_elements_text(${JSON.stringify(row.platforms)}::jsonb)) FOR SHARE`)
      if(available.rowCount!==row.platforms.length)fail(409,'Набор каналов получателя изменился')
      const tag=source.tag||''
      if(row.allowed_rubrics.length && !row.allowed_rubrics.includes(tag))fail(409,'Рубрика не входит в условия передачи')
      const rubric=(await tx.execute(sql`SELECT name,signature FROM editorial_rubrics WHERE org_id=${org}
        AND (name=${tag} OR source_name=${tag}) ORDER BY (name=${tag}) DESC,name LIMIT 1 FOR SHARE`)).rows[0]
      const signature=rubric?.signature??''
      const timing=(await tx.execute(sql`WITH first_post AS (
        SELECT min(confirmed_at)+${row.interval_minutes}::int*interval '1 minute' AS earliest FROM confirmed_channel_placements
        WHERE material_id=${row.source_material_id} AND revision=${row.source_revision}),
        clock AS (SELECT (date_trunc('minute',earliest)+CASE WHEN earliest>date_trunc('minute',earliest)
          THEN interval '1 minute' ELSE interval '0 minutes' END) AT TIME ZONE 'Europe/Moscow' AS local FROM first_post)
        SELECT to_char(local,'YYYY-MM-DD') AS day,to_char(local,'HH24:MI') AS time FROM clock`)).rows[0]
      const versions={}
      if(row.mode==='exact'){
        for(const platform of row.platforms){
          const version=source.versions?.[platform]
          if(typeof version==='string' && version.trim())versions[platform]=[version,signature].filter(Boolean).join('\n\n')
        }
      }
      const content={organization:org,title:title??source.title,body:body??source.body,tag:rubric?.name??tag,rubricSignature:signature,
        date:timing.day??'',time:timing.time??'',eventDate:source.eventDate??'',status:'draft',placed:[],platforms:row.platforms,versions}
      const material=randomUUID()
      await tx.execute(sql`INSERT INTO materials(id,org_id,event_id,interagency_variant,title,body,planned_on,content)
        VALUES(${material},${org},${row.event_id},true,${content.title},${content.body},${timing.day}::date,${JSON.stringify(content)}::jsonb)`)
      await tx.execute(sql`UPDATE interagency_transfers SET status='accepted',decided_at=now(),decided_by=${actor.id},target_material_id=${material} WHERE id=${transfer}`)
      return {id:material,status:'accepted'}
    })
  })
}
