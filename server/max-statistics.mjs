import {registerStatisticsWorker,count} from './statistics-worker.mjs'
import {readMaxResponse} from './max-delivery.mjs'

const max={
  platform:'max',source:'Макс API',pattern:()=>'^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$',
  async read(config,refs,request){
    const query=new URLSearchParams({message_ids:refs.join(','),count:String(refs.length)})
    const response=await request('https://platform-api2.max.ru/messages?'+query,{
      method:'GET',headers:{Authorization:config.token},redirect:'error',signal:AbortSignal.timeout(20000)
    })
    const results=new Map()
    if(!response.ok)return results
    const data=await readMaxResponse(response)
    for(const message of data.messages ?? []){
      if(message?.recipient?.chat_type!=='channel' || message.recipient.chat_id!==config.target || !refs.includes(message.body?.mid))continue
      results.set(message.body.mid,{views:count(message.stat?.views),reach:null,reactions:null,comments:null,reposts:null})
    }
    return results
  }
}

export function registerMaxStatisticsWorker(boss,pool,env=process.env,request=fetch){
  return registerStatisticsWorker(boss,pool,max,env,request)
}
