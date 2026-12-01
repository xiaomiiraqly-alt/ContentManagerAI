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
    configs.push({channel:row.id,target,token,...(row.platform!==platform?{key:row.platform,network:platform}:{})})
  }
  return configs
}