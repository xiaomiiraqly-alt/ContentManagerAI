import assert from 'node:assert/strict'
import { openQueue,quarantineQueue as queue } from '../server/queue.mjs'

import { PgBoss } from 'pg-boss'

const boss=process.argv[2]==='create'
  ? await openQueue(process.env.DATABASE_URL)
  : new PgBoss({connectionString:process.env.DATABASE_URL,monitorIntervalSeconds:1,maintenanceIntervalSeconds:1,superviseIntervalSeconds:1})
if(process.argv[2]!=='create') await boss.start()
try {
  if(process.argv[2]==='create') {
    const normal=await boss.send(queue,{type:'normal'})
    const priority=await boss.send(queue,{type:'priority'},{priority:10})
    const delayed=await boss.send(queue,{type:'later'},{priority:20,startAfter:new Date(Date.now()+3600000)})
    const recoveryQueue='test-worker-recovery'
    await boss.createQueue(recoveryQueue,{expireInSeconds:2,retryLimit:1,retryDelay:0})
    const abandoned=await boss.send(recoveryQueue,{})
    assert.equal((await boss.fetch(recoveryQueue))[0]?.id,abandoned)
    const result=JSON.stringify({normal,priority,delayed,abandoned})
    process.stdout.write(result,()=>process.exit(0))
    await new Promise(()=>{})
  } else {
    const ids=JSON.parse(process.argv[3])
    for(const id of [ids.priority,ids.normal]) {
      const jobs=await boss.fetch(queue,{batchSize:1,priority:true})
      assert.equal(jobs[0]?.id,id)
      await boss.complete(queue,id)
    }
    assert.equal((await boss.fetch(queue)).length,0)
    const recoveryQueue='test-worker-recovery'
    const deadline=Date.now()+60000
    let claimed=[]
    while(Date.now()<deadline && !claimed.length) {
      await boss.supervise(recoveryQueue)
      const attempts=await Promise.all([boss.fetch(recoveryQueue),boss.fetch(recoveryQueue)])
      claimed=attempts.flat()
      if(!claimed.length) await new Promise(resolve=>setTimeout(resolve,500))
    }
    assert.deepEqual(claimed.map(job=>job.id),[ids.abandoned])
    await boss.complete(recoveryQueue,ids.abandoned)
    const recovered=await boss.getJobById(recoveryQueue,ids.abandoned)
    assert.equal(recovered.retryCount,1)
    assert.equal(recovered.state,'completed')
    const future=await boss.getJobById(queue,ids.delayed)
    assert.equal(future.state,'created')
    assert.ok(new Date(future.startAfter).getTime()>Date.now())
  }
} finally { await boss.stop() }


