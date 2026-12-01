export async function channelConnections(pool,platform,env,operation){
  const prefix=platform.toUpperCase()
  const {rows}=await pool.query('SELECT id, org_id FROM channels WHERE platform=$1 ORDER BY id',[platform])
  const configs=[]
  for(const row of rows){
    const suffix=row.org_id.toUpperCase()
    const token=env[prefix+'_TOKEN_'+suffix]
    const target=env[prefix+'_TARGET_'+suffix]
    if(!token || !target)continue
    if(operation==='statistics' && (env['STATISTICS_'+prefix+'_ENABLED_'+suffix]!=='true' || !/^-?[1-9]\d*$/.test(target)))continue
    configs.push({channel:row.id,target,token})
  }
  return configs
}