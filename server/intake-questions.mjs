import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {botTransport} from './intake-bot-transport.mjs'
import {effectiveRoutes} from './intake-bot-settings.mjs'
export function registerQuestions(app,db,user,access,fail,env=process.env,transport=botTransport()){
  const path='/api/organizations/:org/intake-tracking/:id/questions'
  app.get(path,async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    return db.transaction(async tx=>{await access(tx,actor,org)
      return (await tx.execute(sql`SELECT q.id,q.body,q.state,q.reply,q.answered_at FROM intake_bot_questions q
        JOIN materials m ON m.id=q.material_id WHERE m.org_id=${org} AND m.id=${id} ORDER BY created_at,id`)).rows
    })
  })
  app.put(path+'/:question/confirm',async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id),question=z.uuid().parse(req.params.question)
    const v=z.strictObject({external:z.string().trim().min(1).max(200)}).parse(req.body)
    return db.transaction(async tx=>{await access(tx,actor,org,true)
      const changed=await tx.execute(sql`UPDATE intake_bot_questions q SET state='sent',external_id=${v.external} FROM materials m
        WHERE q.id=${question} AND q.material_id=${id} AND m.id=q.material_id AND m.org_id=${org} AND
          (q.state='uncertain' OR (q.state='sending' AND q.created_at<now()-interval '2 minutes'))`)
      if(!changed.rowCount)fail(409,'Доставка уже уточнена или ещё выполняется.')
      return {state:'sent'}
    })
  })
  app.post(path,async req=>{
    const actor=await user(req),org=req.params.org,id=z.uuid().parse(req.params.id)
    const v=z.strictObject({id:z.uuid(),body:z.string().trim().min(1).max(4000)}).parse(req.body)
    const prepared=await db.transaction(async tx=>{await access(tx,actor,org,true)
      const receipt=(await tx.execute(sql`SELECT * FROM intake_bot_receipts WHERE org_id=${org} AND material_id=${id} FOR SHARE`)).rows[0]
      if(!receipt)fail(422,'У этой заявки нет адресата в боте.')
      const settings=(await effectiveRoutes(tx,env,org,receipt.provider)).find(r=>r.chat===receipt.chat_id)
      if(!settings?.token)fail(503,'Настройте подключение и токен чата.')
      const inserted=await tx.execute(sql`INSERT INTO intake_bot_questions(id,material_id,actor,body,state)
        VALUES(${v.id},${id},${actor.id},${v.body},'sending') ON CONFLICT DO NOTHING`)
      if(!inserted.rowCount){
        const prev=(await tx.execute(sql`SELECT state FROM intake_bot_questions WHERE id=${v.id} AND actor=${actor.id}
          AND material_id=${id} AND body=${v.body}`)).rows[0]
        if(!prev)fail(409,'Идентификатор вопроса занят.')
        return {state:prev.state}
      }
      return {receipt,settings}
    })
    if(prepared.state)return prepared
    try{
      const answer=await transport.send(prepared.receipt.provider,prepared.settings.token,prepared.receipt,v.body)
      await db.execute(sql`UPDATE intake_bot_questions SET state='sent',external_id=${answer} WHERE id=${v.id}`)
      return {state:'sent'}
    }catch{await db.execute(sql`UPDATE intake_bot_questions SET state='uncertain' WHERE id=${v.id}`)
      fail(502,'Доставка не подтверждена. Проверьте переписку перед повторной отправкой.')}
  })
}
