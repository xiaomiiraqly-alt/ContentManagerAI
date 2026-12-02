import {sql} from 'drizzle-orm'
const numbers=new Set(['error_code','post_id','message_id','date','retry_after','owner_id','video_id'])
function receipt(data){
  if(!data || typeof data!=='object')return {}
  if(Array.isArray(data))return data.slice(0,20).map(receipt)
  const out={}
  for(const [k,v] of Object.entries(data)){
    if(numbers.has(k) && Number.isSafeInteger(v))out[k]=v
    else if(['ok','success'].includes(k) && typeof v==='boolean')out[k]=v
    else if(k==='response' && Number.isSafeInteger(v))out[k]=v
    else if(k==='code' && typeof v==='string' && /^[a-zA-Z0-9._-]{1,60}$/.test(v))out[k]=v
    else if(['result','error','response','parameters','message','body','items'].includes(k) && v && typeof v==='object')out[k]=receipt(v)
  }
  return out
}
export function loggedTransport(db,job,platform,request){
  return async(url,init)=>{
    const endpoint=new URL(url)
    const method=platform==='telegram'?endpoint.pathname.split('/').pop():platform==='vk' && endpoint.hostname==='api.vk.com'?endpoint.pathname.split('/').pop():
      platform==='max' && endpoint.hostname==='platform-api2.max.ru'?endpoint.pathname.split('/')[1]:'upload'
    async function record(status,value){
      await db.execute(sql`INSERT INTO delivery_api_responses(delivery_id,method,http_status,receipt) VALUES(${job},${method},${status},${JSON.stringify(value)}::jsonb)`)
    }
    let response
    try{response=await request(url,init)}catch(error){await record(null,{reason:'transport_error'});throw error}
    let data={}
    if(method!=='upload'){
      const reader=response.clone().body?.getReader()
      if(reader){
        const chunks=[];let total=0
        try{
          for(;;){const {done,value}=await reader.read();if(done)break
            total+=value.byteLength
            if(total>65536){void reader.cancel();break}
            chunks.push(value)
          }
          if(total<=65536)data=receipt(JSON.parse(Buffer.concat(chunks).toString()))
        }catch{}
      }
    }
    await record(response.status,data)
    return response
  }
}
