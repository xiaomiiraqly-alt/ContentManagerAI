const reserved=new Set(['localhost','local','localdomain','internal','intranet','private','corp','lan','home','arpa','onion','invalid','test','example','alt'])

export function searchDomain(value){
  if(value===undefined||value==='')return ''
  if(typeof value!=='string'||!/^([\p{L}\p{M}\p{N}.\-]+)$/u.test(value.trim()))return null
  try{
    const domain=new URL('https://'+value.trim()).hostname.replace(/\.$/,'')
    const labels=domain.split('.')
    if(domain.length>253||labels.length<2||!/[a-z]/.test(labels.at(-1))||reserved.has(labels.at(-1)))return null
    if(labels.some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))return null
    return domain
  }catch{return null}
}
