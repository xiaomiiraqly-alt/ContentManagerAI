import {z} from 'zod'
import {sql} from 'drizzle-orm'
import {enqueueApprovedDelivery} from './enqueue-approved-delivery.mjs'
export function registerDeliveryGroup(app,db,user,fail){
  app.post('/api/posts/:id/delivery-group',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const {revision,channels,at}=z.strictObject({revision:z.number().int().positive(),at:z.iso.datetime(),
      channels:z.array(z.string().min(1)).min(1).max(64).refine(a=>a.length===new Set(a).size)}).parse(req.body)
    return db.transaction(async tx=>{
      const jobs=[]
      for(const channel of [...channels].sort()){
        const job=await enqueueApprovedDelivery(tx,{id,actor,channel,revision,when:'at',at},fail)
        const ok=await tx.execute(sql`SELECT 1 FROM channel_deliveries WHERE id=${job.id} AND dispatch_at=${at}::timestamptz AND after_channel IS NULL`)
        if(!ok.rowCount)fail(409,'Один из каналов уже поставлен на другое время или ждёт предшественника. Отмените его задание.')
        jobs.push({channel,id:job.id,state:job.state})
      }
      return {at,jobs}
    })
  })
}
