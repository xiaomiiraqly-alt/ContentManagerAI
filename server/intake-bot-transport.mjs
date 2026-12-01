import {readPublicHttps} from './read-public-feed.mjs'
const limit=20*1024*1024
const bad=()=>Object.assign(new Error('Провайдер не подтвердил операцию.'),{statusCode:502})
export function botTransport(request=fetch,read=readPublicHttps){
  async function json(url,options){
    try{
      const response=await request(url,{...options,signal:AbortSignal.timeout(15000),redirect:'error'})
      if(!response.ok)throw bad()
      return await response.json()
    }catch{throw bad()}
  }
  return {
    async download(provider,token,file){
      let url=file.url
      if(provider==='telegram'){
        const data=await json('https://api.telegram.org/bot'+token+'/getFile?file_id='+encodeURIComponent(file.reference))
        const path=data.result?.file_path
        if(!data.ok || !path || !/^[\w/.-]+$/.test(path) || path.split('/').includes('..') || data.result.file_size>limit)throw bad()
        url='https://api.telegram.org/file/bot'+token+'/'+path
      }
      if(!url)throw bad()
      const {raw}=await read(url,{maxBytes:limit,accept:'*/*',requestMs:30000})
      if(!raw?.length || raw.length>limit)throw bad()
      return raw
    },
    async send(provider,token,receipt,body){
      if(provider==='telegram'){
        const data=await json('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',
          headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:receipt.chat_id,text:body,
          reply_parameters:{message_id:Number(receipt.message_id)}})})
        if(!data.ok||!data.result?.message_id)throw bad()
        return String(data.result.message_id)
      }
      const data=await json('https://platform-api.max.ru/messages?chat_id='+encodeURIComponent(receipt.chat_id),{method:'POST',
        headers:{authorization:token,'content-type':'application/json'},body:JSON.stringify({text:body,link:{type:'reply',mid:receipt.message_id}})})
      const id=data.message?.body?.mid??data.body?.mid
      if(!id)throw bad()
      return String(id)
    }
  }
}
