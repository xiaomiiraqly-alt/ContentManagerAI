import {createHash,randomUUID} from 'node:crypto'
import {sql} from 'drizzle-orm'
import {z} from 'zod'

export function registerBatchDraft(app,db,user,fail){
  const payload=z.object({step:z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),expectedResult:z.string().min(1).max(30000)})
  app.post('/api/organizations/:id/process-batches/:batch/runs/:run/draft',async req=>{
    const actor=await user(req),org=req.params.id
    const batch=z.uuid().parse(req.params.batch),id=z.uuid().parse(req.params.run)
    const parsed=payload.safeParse(req.body)
    if(!parsed.success || !parsed.data.expectedResult.trim())fail(422,'Выберите готовый текст длиной до 30 000 знаков')
    const {step,expectedResult}=parsed.data
    return db.transaction(async tx=>{
      const permission=(await tx.execute(sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.user_id=${actor.id} AND m.org_id=${org} AND NOT u.disabled FOR SHARE OF m,u`)).rows[0]
      if(!['admin','editor','approver'].includes(permission?.role))fail(403,'Недостаточно прав для создания черновика')
      const owner=(await tx.execute(sql`SELECT cancelled FROM editorial_process_batches WHERE id=${batch} AND org_id=${org} FOR SHARE`)).rows[0]
      if(!owner)fail(404,'Пакет недоступен')
      if(owner.cancelled)fail(409,'Пакет отменён')
      const run=(await tx.execute(sql`SELECT source_snapshot,state FROM editorial_process_runs WHERE id=${id}
        AND batch_id=${batch} AND org_id=${org} FOR UPDATE`)).rows[0]
      if(!run)fail(404,'Запуск не найден в выбранном пакете')
      const current=Object.hasOwn(run.state,step)?run.state[step]:null
      if(current?.status!=='done'||current.result!==expectedResult)fail(409,'Результат шага изменился или ещё не готов')
      const hash=createHash('sha256').update(expectedResult,'utf8').digest('hex')
      const prior=(await tx.execute(sql`SELECT material_id FROM process_batch_drafts WHERE run_id=${id} AND step_id=${step} AND result_hash=${hash}`)).rows[0]
      if(prior){
        if(!prior.material_id)fail(410,'Созданный ранее черновик удалён')
        return {id:prior.material_id,created:false}
      }
      const source=run.source_snapshot
      const platforms=source.platforms?.length?source.platforms:[source.platform||'telegram']
      const draft={organization:org,title:source.title,body:expectedResult,platforms,tag:source.tag||'',sources:source.sources??[],
        sourceConflict:source.sourceConflict||'',date:'',time:'',status:'draft',placed:[]}
      const material=randomUUID()
      await tx.execute(sql`INSERT INTO materials(id,org_id,title,body,content)
        VALUES(${material},${org},${draft.title},${expectedResult},${JSON.stringify(draft)}::jsonb)`)
      await tx.execute(sql`INSERT INTO process_batch_drafts(run_id,step_id,result_hash,material_id,created_by)
        VALUES(${id},${step},${hash},${material},${actor.id})`)
      return {id:material,created:true}
    })
  })
}
