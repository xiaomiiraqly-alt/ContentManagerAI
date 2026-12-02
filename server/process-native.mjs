import {attachPhotoCopy} from './photo-variants.mjs'
import {drizzle} from 'drizzle-orm/node-postgres'
import {sql} from 'drizzle-orm'
import {activeDocument} from './knowledge-policy.mjs'
import {enqueueApprovedDelivery} from './enqueue-approved-delivery.mjs'
import {createHash,randomUUID} from 'node:crypto'

const photo={width:1080,height:1080,fit:'contain',position:'centre',format:'jpeg',quality:85}

export async function nativeStep(client,run,step,prompt){
  const success=result=>({status:'done',result:typeof result==='string'?result:JSON.stringify(result)})
  const failure=error=>({status:'failed',error})
  let snap=run.source_snapshot||{}
  if(!run.source_snapshot && run.source_material_id){
    try{snap=JSON.parse(run.initial_input)}catch{/* Manually entered text has no file references. */}
  }
  if(step.kind==='search'){
    const {rows}=await drizzle(client).execute(sql`SELECT d.title,c.document_id,c.revision,c.page,left(c.body,1000) AS excerpt
      FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id AND d.revision=c.revision
      JOIN knowledge_versions v ON v.document_id=c.document_id AND v.revision=c.revision
      JOIN assets a ON a.id=v.asset_id AND a.org_id=d.org_id AND a.state='clean' AND a.sha256=v.source_hash
      WHERE ${activeDocument(run.org_id)} AND c.search_terms @@ plainto_tsquery('russian',left(${prompt},500))
      ORDER BY ts_rank(c.search_terms,plainto_tsquery('russian',left(${prompt},500))) DESC,c.document_id,c.page,c.part LIMIT 8`)
    return success(rows)
  }
  if(step.kind==='attach'){
    const post=(await client.query('SELECT revision,content FROM materials WHERE id=$1 AND org_id=$2 FOR UPDATE',[run.source_material_id,run.org_id])).rows[0]
    if(!post || post.content.status!=='draft')return failure('Прикрепление доступно только к исходному черновику')
    const expected=run.source_revision||snap.revision
    if(!expected || post.revision!==expected)return failure('Исходная версия карточки изменилась')
    const rendered=step.needs.filter(id=>run.blueprint.steps.find(s=>s.id===id)?.kind==='render')
      .flatMap(id=>JSON.parse(run.state[id].result))
    if(!rendered.length)return failure('Шаг ожидает готовые варианты фотографий')
    const files={...post.content.channelFiles},attached=[]
    for(const channel of post.content.platforms||[]){
      const current=[...(files[channel]||[])]
      for(const result of rendered){
        const copy=await attachPhotoCopy(drizzle(client),result.asset_id,result.variant_id,channel,{id:run.created_by},process.env.FILE_ROOT||'./var/private',(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})})
        if(!current.some(f=>f.id===copy.id))current.push(copy)
        attached.push({channel,...copy})
      }
      files[channel]=current
    }
    await client.query("UPDATE materials SET revision=revision+1,content=jsonb_set(content,'{channelFiles}',$2::jsonb) WHERE id=$1",[run.source_material_id,JSON.stringify(files)])
    return success(attached)
  }
  if(step.kind==='quality'){
    const {rows}=await client.query(`SELECT a.id,a.state,coalesce(r.verified,false) AS rights_ok FROM catalog_asset_ids($1::jsonb) i
      LEFT JOIN assets a ON a.id=i AND a.org_id=$2 LEFT JOIN LATERAL
        (SELECT verified FROM asset_rights_versions WHERE asset_id=a.id ORDER BY revision DESC LIMIT 1) r ON true`,[JSON.stringify(snap),run.org_id])
    const issues=[]
    if(!snap.title)issues.push('Не указан заголовок')
    if(!snap.sources?.length)issues.push('Отсутствуют проверенные источники')
    if(!rows.length)issues.push('Отсутствуют вложения')
    if(rows.some(r=>r.state!=='clean'||!r.rights_ok))issues.push('Требуют проверки безопасность или права на вложения')
    return success({decision:issues.length?'Требуются исправления':'Готово к ручной проверке',issues,media:prompt.slice(0,8000)})
  }
  if(step.kind==='render'){
    const jobs=await client.query(`INSERT INTO photo_export_jobs(id,asset_id,source_hash,settings,requested_by)
      SELECT gen_random_uuid(),a.id,a.sha256,$3::jsonb,$4 FROM catalog_asset_ids($1::jsonb) i
      JOIN assets a ON a.id=i AND a.org_id=$2 AND a.state='clean' AND a.sha256 IS NOT NULL AND a.bytes BETWEEN 1 AND 20971520
      WHERE lower(a.name) ~ '\\.(jpeg|jpg|webp|png)$'
      ORDER BY a.id ON CONFLICT(asset_id,source_hash,settings,renderer_version) DO UPDATE SET asset_id=excluded.asset_id
      RETURNING id,asset_id,state,variant_id`,[JSON.stringify(snap),run.org_id,JSON.stringify(photo),run.created_by])
    if(!jobs.rowCount)return failure('В снимке карточки нет проверенной фотографии')
    if(jobs.rows.some(j=>['failed','cancelled'].includes(j.state)))return failure('Экспорт не завершён. Откройте очередь обработки фотографий.')
    if(jobs.rows.some(j=>j.state!=='ready'))return {status:'deferred',prompt,retryAt:new Date(run.db_now.getTime()+60000).toISOString(),reason:'Фотографии в очереди обработки'}
    return success(jobs.rows)
  }
  const hash=createHash('sha256').update(prompt).digest('hex')
  const existing=(await client.query('SELECT output_id FROM process_native_outputs WHERE run_id=$1 AND step=$2 AND input_hash=$3',[run.id,step.id,hash])).rows[0]
  if(existing)return success(existing.output_id)
  if(step.kind==='delivery'){
    const approval=step.needs.map(id=>run.state[id]).find(s=>s.approvedBy && s.approvedMaterialRevision)
    if(!approval || !run.source_material_id)return failure('Требуется ручное согласование версии материала в предыдущем шаге')
    const channel=(await client.query(`SELECT id FROM channels WHERE org_id=$1 AND platform=$2 AND automation_allowed('delivery',org_id,id,$3)`,[run.org_id,step.channel,run.definition_id])).rows[0]
    if(!channel)return failure('Канал недоступен или доставка выключена')
    try{
      const task=await enqueueApprovedDelivery(drizzle(client),{id:run.source_material_id,actor:{id:approval.approvedBy},channel:channel.id,revision:approval.approvedMaterialRevision},(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode})})
      await client.query('INSERT INTO process_native_outputs VALUES($1,$2,$3,$4)',[run.id,step.id,hash,task.id])
      return success(task.id)
    }catch(error){if(error.statusCode)return failure(error.message);throw error}
  }
  const id=randomUUID()
  if(step.kind==='fact'){
    if(snap.kind!=='event')return failure('Для записи факта выберите событие в пакете')
    const event=await client.query('SELECT id FROM production_events WHERE id=$1 AND org_id=$2 FOR UPDATE',[snap.id,run.org_id])
    if(!event.rowCount)return failure('Исходное событие недоступно')
    const source=snap.facts?.find(f=>f.source_url && f.excerpt)
    if(!source || !prompt.trim())return failure('Нужны утверждение и источник с выдержкой')
    await client.query(`INSERT INTO production_event_facts(event_id,id,ordinal,claim,kind,source_url,source_date,excerpt,state)
      SELECT $1,$2,coalesce(max(ordinal),0)+1,$3,'statement',$4,$5,$6,'unconfirmed' FROM production_event_facts WHERE event_id=$1`,
    [snap.id,id,prompt.slice(0,2000),source.source_url,source.source_date,source.excerpt])
    await client.query('UPDATE production_events SET revision=revision+1,updated_at=now(),updated_by=$2 WHERE id=$1',[snap.id,run.created_by])
  }else if(step.kind==='handoff'){
    await client.query(`INSERT INTO production_tasks(id,org_id,material_id,title,assignee,due_on,state,created_by)
      VALUES($1,$2,$3,$4,$5,(now() AT TIME ZONE 'Europe/Moscow')::date,'open',$5)`,
    [id,run.org_id,run.source_material_id,'Проверить и согласовать выдачу · '+(prompt||snap.title||step.label).slice(0,125),run.created_by])
  }else return failure('Неизвестный тип этапа')
  await client.query('INSERT INTO process_native_outputs VALUES($1,$2,$3,$4)',[run.id,step.id,hash,id])
  return success(id)
}
