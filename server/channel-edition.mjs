// Adapt only the selected editorial version to its network-specific transport.
export function channelEdition(snapshot,key,network){
  if(!snapshot || !key || key===network)return snapshot
  const post={...snapshot}
  for(const field of ['versions','seriesLayouts','channelFiles']){
    post[field]={[network]:snapshot[field]?.[key]}
  }
  return post
}
