import {vkCall} from './vk-delivery.mjs'
import {collectStatistics,registerStatisticsWorker,count} from './statistics-worker.mjs'

const vk={
  platform:'vk',source:'VK API',pattern:target=>'^-'+target.replace(/^-/,'')+'_[1-9][0-9]*$',
  async read(config,refs,request){
    const owner='-'+config.target.replace(/^-/,'')
    const response=await vkCall(request,config.token,'wall.getById',{posts:refs.join(',')})
    const results=new Map()
    if(response.ok && !response.body.error && Array.isArray(response.body.response?.items)){
      for(const post of response.body.response.items){
        if(!post || post.is_deleted || String(post.owner_id)!==owner || !Number.isSafeInteger(post.id))continue
        results.set(owner+'_'+post.id,{views:count(post.views?.count),reach:null,reactions:count(post.likes?.count),
          comments:count(post.comments?.count),reposts:count(post.reposts?.count)})
      }
    }
    return results
  }
}

export function collectVkStatistics(db,config,request=fetch){return collectStatistics(db,config,vk,request)}
export function registerVkStatisticsWorker(boss,pool,env=process.env,request=fetch){
  return registerStatisticsWorker(boss,pool,vk,env,request)
}
