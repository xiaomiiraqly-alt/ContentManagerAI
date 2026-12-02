import {createHash,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {Client} from 'pg'
import {z} from 'zod'

const uuid=z.uuid()
const note=z.string().trim().min(1).max(2000)
const positive=z.coerce.number().int().positive()
const commands={
  prepare:z.strictObject({}),status:z.strictObject({}),
  reconcile:z.strictObject({id:uuid,fingerprint:z.string().regex(/^[0-9a-f]{64}$/),note}),
  release:z.strictObject({id:uuid}),
  'resolve-queue':z.strictObject({id:uuid,delivery:uuid,outcome:z.enum(['absent','withhold']),note}),
  'resolve-operation':z.strictObject({id:uuid,operation:uuid,outcome:z.enum(['confirmed','rejected']),note}),
  'resolve-edit':z.strictObject({id:uuid,material:uuid,revision:positive,channel:z.string().min(1),edition:positive,outcome:z.literal('absent'),note})
}

async function ensureGuard(client){
  // The restored application may still be on a version preceding the recovery guard.
  await client.query('SELECT pg_advisory_xact_lock(684204)')
  if((await client.query("SELECT to_regclass('restore_delivery_guard') AS relation")).rows[0].relation)return
  const ready=await client.query('SELECT 1 FROM schema_versions WHERE version=46')
  if(!ready.rowCount)throw Error('Сначала примените миграции приложения в изолированной копии с остановленными обработчиками')
  await client.query(await readFile(new URL('./063.sql',import.meta.url),'utf8'))
  await client.query('INSERT INTO schema_versions(version) VALUES(63) ON CONFLICT DO NOTHING')
}

async function evidence(client){
  // A bounded cursor keeps a long delivery history out of the CLI process heap.
  const hash=createHash('sha256')
  const {rows:[tables]}=await client.query("SELECT to_regclass('placement_operations') IS NOT NULL AS operations,to_regclass('delivery_api_responses') IS NOT NULL AS responses,to_regclass('restore_queue_reviews') IS NOT NULL AS queue")
  if(tables.operations)await client.query('LOCK TABLE placement_operations IN SHARE MODE NOWAIT')
  if(tables.queue)await client.query('LOCK TABLE restore_queue_reviews IN SHARE MODE NOWAIT')
  if(tables.responses)await client.query('LOCK TABLE delivery_api_responses IN SHARE MODE NOWAIT')
  await client.query(`DECLARE restore_evidence NO SCROLL CURSOR FOR
    SELECT sha256(convert_to(jsonb_build_array(kind,data)::text,'UTF8')) AS digest FROM (
      SELECT 'delivery' AS kind,d.id::text AS key,to_jsonb(d) AS data FROM channel_deliveries d
      UNION ALL SELECT 'placement',jsonb_build_array(p.material_id,p.revision,p.channel_id)::text,to_jsonb(p) FROM manual_placements p
      UNION ALL SELECT 'edit',jsonb_build_array(e.material_id,e.revision,e.channel_id,e.edition)::text,to_jsonb(e) FROM placement_edits e
      ${tables.queue?"UNION ALL SELECT 'queue-review',q.recovery_id::text||q.delivery_id::text,to_jsonb(q) FROM restore_queue_reviews q":''}
      ${tables.operations?"UNION ALL SELECT 'operation',op.id::text,to_jsonb(op) FROM placement_operations op":''}
      ${tables.responses?"UNION ALL SELECT 'receipt',r.ordinal::text,to_jsonb(r) FROM delivery_api_responses r":''}
      UNION ALL SELECT 'channel',c.id,jsonb_build_array(c.id,c.org_id,c.platform,c.url,c.external_id) FROM channels c
    ) journal ORDER BY kind COLLATE "C",key COLLATE "C"`)
  while(true){
    const chunk=await client.query('FETCH FORWARD 512 FROM restore_evidence')
    for(const row of chunk.rows)hash.update(row.digest)
    if(chunk.rowCount<512)break
  }
  await client.query('CLOSE restore_evidence')
  const deliveries=(await client.query(`SELECT id,material_id AS "materialId",channel_id AS channel,revision,state,requested_at AS "requestedAt"
    FROM channel_deliveries WHERE state IN ('queued','sending','unknown') ORDER BY requested_at,id`)).rows
  const edits=(await client.query(`SELECT material_id AS "materialId",revision,channel_id AS channel,edition,api_state AS state
    FROM placement_edits WHERE api_state IN ('pending','unknown') AND confirmed_at IS NULL ORDER BY material_id,revision,channel_id,edition`)).rows
  const operations=tables.operations?(await client.query("SELECT id,kind,state,channel_id AS channel FROM placement_operations WHERE kind IN ('withdraw','media') AND state IN ('pending','unknown') ORDER BY id")).rows:[]
  const queueReviews=tables.queue?(await client.query(`SELECT q.delivery_id AS id,d.channel_id AS channel FROM restore_queue_reviews q JOIN channel_deliveries d ON d.id=q.delivery_id
    JOIN restore_delivery_guard g ON g.recovery_id=q.recovery_id WHERE q.outcome IS NULL AND d.state='queued' ORDER BY q.delivery_id`)).rows:[]
  return {fingerprint:hash.digest('hex'),deliveries,edits,...(tables.operations?{operations}:{}),...(tables.queue?{queueReviews}:{})}
}

export async function restoredDeliveryCommand(client,command='prepare',raw={}){
  if(!Object.hasOwn(commands,command))throw Error('Неизвестная команда восстановления')
  const args=commands[command].parse(raw)
  await client.query('BEGIN')
  try{
    await client.query("SET LOCAL TIME ZONE 'UTC'")
    if(command==='prepare')await ensureGuard(client)
    // The publication worker takes the normal delivery gate before starting a job.
    // Use the same lock order here and keep the normal gate paused on release.
    const gate=(await client.query('SELECT paused FROM delivery_control WHERE singleton FOR UPDATE')).rows[0]
    const guard=(await client.query('SELECT recovery_id FROM restore_delivery_guard WHERE singleton FOR UPDATE')).rows[0]
    if(!gate || !guard)throw Error('Состояние блокировки доставок недоступно')
    let recoveryId=guard.recovery_id,result
    if(command==='prepare'){
      if(!recoveryId){
        recoveryId=randomUUID()
        await client.query('INSERT INTO restore_delivery_cases(id) VALUES($1)',[recoveryId])
        await client.query('UPDATE restore_delivery_guard SET recovery_id=$1 WHERE singleton',[recoveryId])
      }
      await client.query('UPDATE restore_delivery_cases SET reviewed_at=NULL,reviewed_by=NULL,review_fingerprint=NULL,review_note=NULL WHERE id=$1',[recoveryId])
      if(!gate.paused)await client.query('UPDATE delivery_control SET paused=true,revision=revision+1,updated_by=NULL,updated_at=now() WHERE singleton')
      if((await client.query("SELECT to_regclass('restore_queue_reviews') AS name")).rows[0].name)
        await client.query("INSERT INTO restore_queue_reviews(recovery_id,delivery_id) SELECT $1,id FROM channel_deliveries WHERE state='queued' ON CONFLICT DO NOTHING",[recoveryId])
      const sessions=await client.query('DELETE FROM sessions')
      if((await client.query("SELECT to_regclass('account_links') AS table_name")).rows[0].table_name){
        await client.query('UPDATE account_links SET used_at=now() WHERE used_at IS NULL')
      }
      const deliveries=await client.query("UPDATE channel_deliveries SET state='unknown',detail='Исход отправки требует сверки после восстановления' WHERE state='sending'")
      const edits=await client.query("UPDATE placement_edits SET api_state='unknown' WHERE api_state='pending' AND confirmed_at IS NULL")
      let uncertainOperations=0
      if((await client.query("SELECT to_regclass('placement_operations') AS name")).rows[0].name){
        uncertainOperations=(await client.query("UPDATE placement_operations SET state='unknown',resolution='Сверьте площадку после восстановления' WHERE kind IN ('media','withdraw') AND state='pending'")).rowCount
      }
      // An old snapshot cannot prove whether a deferred external request already ran.
      let cancelledExternalAi=0
      if((await client.query("SELECT to_regclass('deferred_editor_ai') AS relation")).rows[0].relation){
        const cancelled=await client.query(`UPDATE deferred_editor_ai SET state='cancelled',lease=NULL,updated_at=now(),
          detail='После восстановления требуется новое разрешение на внешнюю обработку'
          WHERE state IN ('waiting','running') AND payload->>'allowExternal'='true'`)
        cancelledExternalAi=cancelled.rowCount
      }
      result={blocked:true,recoveryId,cancelledExternalAi,revokedSessions:sessions.rowCount,uncertainDeliveries:deliveries.rowCount,uncertainEdits:edits.rowCount,...(uncertainOperations?{uncertainOperations}:{})}
    }else{
      if(command!=='status' && (!recoveryId || args.id.toLowerCase()!==recoveryId))throw Error('Идентификатор не соответствует действующей блокировке')
      if(command==='resolve-queue'){
        const reviewed=await client.query(`UPDATE restore_queue_reviews q SET outcome=$1,note=$2,reviewed_at=now(),reviewed_by=current_user
          FROM channel_deliveries d WHERE q.recovery_id=$3 AND q.delivery_id=$4 AND d.id=q.delivery_id AND d.state='queued' AND q.outcome IS NULL RETURNING q.delivery_id`,
          [args.outcome,args.note,recoveryId,args.delivery])
        if(!reviewed.rowCount)throw Error('Это задание очереди не ожидает решения.')
        if(args.outcome==='withhold')await client.query("UPDATE channel_deliveries SET state='cancelled',cancelled_at=now(),cancel_reason='restore_review',detail=$2 WHERE id=$1 AND state='queued'",[args.delivery,args.note])
        result={recoveryId,delivery:args.delivery,outcome:args.outcome}
      }else if(command==='resolve-operation'){
        const op=await client.query("UPDATE placement_operations SET state=$1,resolved_at=now(),resolution=$2 WHERE id=$3 AND kind IN ('withdraw','media') AND state IN ('unknown','pending') RETURNING id",
          [args.outcome,'Сверка восстановления '+recoveryId+' / '+args.note,args.operation])
        if(!op.rowCount)throw Error('Операция не ожидает сверки')
        result={recoveryId,operation:args.operation,outcome:args.outcome}
      }else if(command==='resolve-edit'){
        const {material,revision,channel,edition}=args
        const update=await client.query(`UPDATE placement_edits SET api_state='rejected'
          WHERE material_id=$1 AND revision=$2 AND channel_id=$3 AND edition=$4 AND confirmed_at IS NULL AND api_state IN ('unknown','pending')`,
          [material,revision,channel,edition])
        if(!update.rowCount)throw Error('Правка не ожидает сверки')
        await client.query(`INSERT INTO restore_edit_reviews(recovery_id,material_id,revision,channel_id,edition,note) VALUES($1,$2,$3,$4,$5,$6)`,
          [recoveryId,material,revision,channel,edition,args.note])
        result={recoveryId,editResult:'absent'}
      }else{
        await client.query('LOCK TABLE channels,channel_deliveries,manual_placements,placement_edits IN SHARE MODE NOWAIT')
        const ledger=await evidence(client)
        const record=recoveryId?(await client.query('SELECT * FROM restore_delivery_cases WHERE id=$1',[recoveryId])).rows[0]:null
        if(command==='status'){
          result={blocked:Boolean(recoveryId),recoveryId,paused:gate.paused,reviewedAt:record?.reviewed_at??null,
            reviewCurrent:Boolean(record?.review_fingerprint===ledger.fingerprint),...ledger}
        }else{
          if(ledger.deliveries.some(row=>row.state!=='queued') || ledger.edits.length || ledger.operations?.length || ledger.queueReviews?.length)throw Error('Остались отправки или правки с неподтверждённым исходом')
          if(command==='reconcile'){
            if(args.fingerprint!==ledger.fingerprint)throw Error('Журнал изменился. Проверьте текущее состояние заново')
            await client.query(`UPDATE restore_delivery_cases SET reviewed_at=now(),reviewed_by=current_user,review_fingerprint=$2,review_note=$3 WHERE id=$1`,
              [recoveryId,ledger.fingerprint,args.note])
            result={blocked:true,recoveryId,reviewed:true,queued:ledger.deliveries.length}
          }else{
            if(!record.reviewed_at || record.review_fingerprint!==ledger.fingerprint)throw Error('Перед снятием блокировки требуется актуальная сверка доставок')
            await client.query('UPDATE restore_delivery_cases SET released_at=now(),released_by=current_user WHERE id=$1',[recoveryId])
            await client.query('UPDATE restore_delivery_guard SET recovery_id=NULL WHERE singleton')
            result={blocked:false,recoveryId,paused:gate.paused}
          }
        }
      }
    }
    await client.query('COMMIT')
    return result
  }catch(error){
    await client.query('ROLLBACK')
    if(error.code==='55P03')throw Error('Журнал сейчас изменяется. Повторите сверку после завершения записи')
    throw error
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const target=process.env.RESTORED_DATABASE_URL
    if(!target)throw Error('Укажите RESTORED_DATABASE_URL восстановленной копии')
    const {positionals,values}=parseArgs({allowPositionals:true,options:Object.fromEntries(
      ['id','fingerprint','note','material','revision','channel','edition','operation','delivery','outcome'].map(key=>[key,{type:'string'}]))})
    if(positionals.length>1)throw Error('Укажите одну команду восстановления')
    const client=new Client({connectionString:target})
    await client.connect()
    try{console.log(JSON.stringify(await restoredDeliveryCommand(client,positionals[0]??'prepare',values)))}
    finally{await client.end()}
  }catch(error){console.error(error.message);process.exitCode=1}
}
