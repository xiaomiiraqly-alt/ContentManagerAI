import { PgBoss } from 'pg-boss'

export const quarantineQueue='quarantine-scan'

export async function openQueue(connectionString) {
  const boss=new PgBoss({connectionString})
  boss.on('error',error=>console.error('Ошибка очереди',error.code || error.name))
  await boss.start()
  try {
    const retryPolicy={retryLimit:3,retryDelay:30,retryBackoff:true,retryDelayMax:120}
    await boss.createQueue(quarantineQueue,retryPolicy)
    const current=await boss.getQueue(quarantineQueue)
    if(Object.entries(retryPolicy).some(([field,value])=>current[field]!==value)) {
      await boss.updateQueue(quarantineQueue,retryPolicy)
    }
    return boss
  } catch(error) {
    await boss.stop()
    throw error
  }
}
