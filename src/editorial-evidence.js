import {seriesLayout,templateFor} from './editor-data.js'

export const reviewLevels={critical:'Критическая ошибка',warning:'Предупреждение',recommendation:'Рекомендация'}

export function editorialInputs(draft,evidence,templates) {
  const facts=(draft.facts??[]).filter(fact=>fact.claim.trim()).map(fact=>{
    const ref=evidence.findIndex(item=>item.id===fact.sourceId)
    return {claim:fact.claim,verified:Boolean(fact.verified),source:ref>=0?ref+1:null}
  })
  const layouts={}
  for(const key of draft.platforms){
    const custom=seriesLayout(draft,key) || templates[key]?.[draft.tag] || templates[key]?.['']
    if(custom){const {layout,tag}=templateFor({[key]:{'':custom}},key,'');layouts[key]={layout,tag}}
  }
  const brief=draft.editorialBrief?.trim()||'',signature=draft.rubricSignature?.trim()||''
  if(!facts.length && !brief && !signature && !Object.keys(layouts).length)return undefined
  return {facts,brief,signature,layouts}
}

export function criticalReview(post){
  return Object.entries(post.aiReviews??{}).some(([target,review])=>{
    if(review.org!==post.organization || (target!=='base'&&!post.platforms?.includes(target)))return false
    const text=target==='base'?post.body:(post.versions?.[target]??post.body)
    return text===review.text && review.findings?.some(finding=>finding.severity==='critical')
  })
}
