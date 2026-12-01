import {rubricPlanner} from './rubric-planning.mjs'
import {hasVerifiedFacts,linkedPlanningFacts} from './planning-facts.mjs'
import {sql} from 'drizzle-orm'
import {initialMatrix} from './content-matrix.mjs'

export async function planIdeas(tx,org,from,to,{dailyLimit=1,platform:onlyPlatform,tag,mode='ideas',exclude='',prefer='',pins=[]}={}) {
  const materials=(await tx.execute(sql`SELECT p.id,p.title,p.revision,p.content,p.weekly_series_id,p.planned_on::text AS day,
    linked.*,t.due_on::text AS task_due FROM materials p ${linkedPlanningFacts} LEFT JOIN revision_tasks t ON t.material_id=p.id AND NOT t.closed
    WHERE p.org_id=${org}
    AND (planned_on IS NULL OR planned_on BETWEEN ${from}::date AND ${to}::date) ORDER BY id`)).rows
  const rubricSchedule=await rubricPlanner(tx,org,from,to)
  const matrices=(await tx.execute(sql`SELECT scope,groups FROM content_matrices WHERE org_id=${org}`)).rows
  const channels=(await tx.execute(sql`SELECT platform FROM channels WHERE org_id=${org}`)).rows.map(c=>c.platform)
  const reserved=(await tx.execute(sql`SELECT platform,day::text AS day FROM planning_reserves WHERE org_id=${org} AND day BETWEEN ${from} AND ${to}`)).rows
  const seriesRows=(await tx.execute(sql`SELECT ch.platform,d.day::date::text AS day FROM weekly_series s CROSS JOIN jsonb_array_elements_text(s.platforms) ch(platform)
    CROSS JOIN generate_series(${from}::timestamp,${to}::timestamp,'1 day') d(day)
    WHERE s.org_id=${org} AND s.enabled AND (s.starts_on IS NULL OR d.day::date>=s.starts_on) AND (s.ends_on IS NULL OR d.day::date<=s.ends_on) AND within_series_horizon(d.day::date,s.horizon_days) AND series_scheduled(s,d.day::date)`)).rows
  const series=new Set(seriesRows.map(row=>row.day+'/'+row.platform))
  const clean=new Set((await tx.execute(sql`SELECT id FROM assets WHERE org_id=${org} AND state='clean'`)).rows.map(a=>a.id))
  const scoped=Object.fromEntries(matrices.map(m=>[m.scope,m.groups]))
  const counts=new Map(),dailyCounts=new Map(),unavailable=new Set(reserved.map(r=>r.day+'/'+r.platform))
  const groups=p=>scoped[p] || scoped.all || initialMatrix(org)
  const targets=(post)=>post.platforms ?? [post.platform || 'telegram']
  function count(post,day) {
    for(const platform of targets(post)) {
      const slot=day+'/'+platform
      dailyCounts.set(slot,(dailyCounts.get(slot)||0)+1)
      if(post.planningLocked || ['ready','published'].includes(post.status))unavailable.add(slot)
      const key=platform+'/'+post.tag
      counts.set(key,(counts.get(key)||0)+1)
      counts.set(platform,(counts.get(platform)||0)+1)
    }
  }
  for(const item of materials) if(item.day)count(item.content,item.day)
  const rescheduling=mode==='reschedule'
  const rank=new Map(prefer.split(',').filter(Boolean).map((id,i)=>[id,i]))
  const pinned=new Map(pins.map(p=>[p.id,p.date]))
  const excluded=new Set(exclude.split(','))
  const ideas=materials.filter(row=>hasVerifiedFacts(row) && !excluded.has(row.id)).filter(({day,weekly_series_id,content:p})=>(rescheduling?Boolean(day && !weekly_series_id):!day) && (!tag || p.tag===tag) && (!onlyPlatform || targets(p).every(c=>c===onlyPlatform)) && p.status==='draft' && !p.planningLocked && !p.sourceConflict?.trim() &&
    
    [p.imageAssetId,p.intakeAssetId,...(p.intakeAssetIds ?? []),...targets(p).flatMap(channel=>(p.channelFiles?.[channel] ?? []).map(file=>file.id))].every(id=>!id || clean.has(id)) && targets(p).length && targets(p).every(c=>channels.includes(c)))
  const result=[]
  const earliest=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date())
  for(let instant=Date.parse(from);instant<=Date.parse(to);instant+=86400000) {
    const date=new Date(instant),day=date.toISOString().slice(0,10)
    if(day<earliest) continue
    const hasCapacity=platform=>{
      const slot=day+'/'+platform
      return !unavailable.has(slot) && (dailyCounts.get(slot)||0)<dailyLimit &&
        !series.has(slot)
    }
    while(true) {
      let best=null
      for(const idea of ideas) {
        const post=idea.content,platforms=targets(post)
        const preference=rubricSchedule.preference(idea,day,platforms)
        if(pinned.has(idea.id) && pinned.get(idea.id)!==day)continue
        if(preference===null || idea.day===day)continue
        if(idea.day && day>idea.day && !post.eventDate && idea.day>=earliest &&
          !platforms.some(p=>unavailable.has(idea.day+'/'+p) || dailyCounts.get(idea.day+'/'+p)>dailyLimit ||
            series.has(idea.day+'/'+p)))continue
        if(idea.expires && idea.expires<day || (post.eventDate || idea.event_day) && (post.eventDate || idea.event_day)!==day || !platforms.every(hasCapacity))continue
        const reasons=[]
        let score=0
        for(const platform of platforms) {
          const g=groups(platform).find(group=>group.tags.includes(post.tag))
          if(!g) break
          const n=g.tags.reduce((sum,t)=>sum+(counts.get(platform+'/'+t)||0),0)
          if(!rescheduling && !post.eventDate && !idea.event_day && g.max!==null && n>=g.max)break
          const total=counts.get(platform)||0
          reasons.push({platform,group:g.name,count:n,total,target:g.target})
          score+=(g.min>n?100:0)+g.target-100*n/(total+1)
        }
        if(reasons.length!==platforms.length)continue
        score=score/platforms.length+preference
        if(rank.has(idea.id))score+=35*(rank.size-rank.get(idea.id))/rank.size
        const fixed=pinned.has(idea.id)?2:Number(Boolean(post.eventDate || idea.event_day))
        if(!best || Number(fixed)>Number(best.fixed) || (fixed===best.fixed && score>best.score))best={idea,score,reasons,fixed}
      }
      if(!best)break
      const {idea,score,reasons}=best
      result.push({id:idea.id,revision:idea.revision,title:idea.title,tag:idea.content.tag,date:day,previousDay:idea.day,
        eventDate:idea.content.eventDate || idea.event_day,preparationDue:idea.content.preparationDue,approvalDue:idea.content.approvalDue,taskDue:idea.task_due,
        platforms:targets(idea.content),score:Math.round(score),reasons})
      rubricSchedule.add(idea.id,idea.content.tag,day)
      // Keep original slots occupied in the preview: every offered subset must fit.
      if(rescheduling) {
        for(const platform of targets(idea.content)) {
          const slot=day+'/'+platform
          dailyCounts.set(slot,(dailyCounts.get(slot)||0)+1)
        }
      } else count(idea.content,day)
      ideas.splice(ideas.indexOf(idea),1)
    }
  }
  return result
}
