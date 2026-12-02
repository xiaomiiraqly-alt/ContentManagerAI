import {readManagedSecret} from './managed-secrets.mjs'
import {channelEnvironment} from '../src/channel-address.js'

export async function channelConnections(pool,platform,env,operation){
  const prefix=platform.toUpperCase()
  const {rows}=await pool.query("SELECT id, org_id, platform FROM channels WHERE split_part(platform,'~',1)=$1 ORDER BY id",[platform])
  const configs=[]
  for(const row of rows){
    const suffix=channelEnvironment(row.org_id,row.platform)
    const token=readManagedSecret(env,prefix+'_TOKEN_'+suffix)
    const target=env[prefix+'_TARGET_'+suffix]
    if(!token || !target)continue
    if(operation==='statistics' && (env['STATISTICS_'+prefix+'_ENABLED_'+suffix]!=='true' || !/^-?[1-9]\d*$/.test(target)))continue
    const config={channel:row.id,target,token,...(row.platform!==platform?{key:row.platform,network:platform}:{})}
    Object.defineProperty(config,'authorized',{value:()=>readManagedSecret(env,prefix+'_TOKEN_'+suffix)===token && env[prefix+'_TARGET_'+suffix]===target})
    configs.push(config)
  }
  return configs
}