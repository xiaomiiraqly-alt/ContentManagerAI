import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {collectEditorialSources} from './editorial-source-context.mjs'
import {compareSources} from '../src/source-comparison.js'
const fact=z.strictObject({id:z.uuid(),claim:z.string().trim().min(1).max(1000)})
export function registerFactResearch(app,db,user,fail){
  app.post('/api/organizations/:id/fact-research',async req=>{
    const actor=await user(req),org=req.params.id,{facts}=z.strictObject({facts:z.array(fact).min(1).max(50)}).parse(req.body)
    return db.transaction(async tx=>{
      const allowed=await tx.execute(sql`SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE org_id=${org} AND u.id=${actor.id}
        AND NOT u.disabled AND role IN ('editor','approver','admin') FOR SHARE OF m,u`)
      if(!allowed.rowCount)fail(403,'Недостаточно прав для сверки фактов.')
      const ids=facts.map(f=>f.id)
      const dependencies=(await tx.execute(sql`WITH visible AS (SELECT p.id,p.org_id,p.title,p.revision,p.content FROM materials p JOIN memberships m
        ON m.org_id=p.org_id AND m.user_id=${actor.id}), states AS (
          SELECT id,org_id,title,revision,content AS v,false AS approved FROM visible UNION ALL
          SELECT p.id,p.org_id,p.title,a.revision,a.snapshot,true FROM material_approvals a JOIN visible p ON p.id=a.material_id)
        SELECT s.id,s.org_id,s.title,s.revision,s.approved,f.value->>'id' AS fact FROM states s CROSS JOIN LATERAL
          jsonb_array_elements(CASE WHEN jsonb_typeof(s.v->'facts')='array' THEN s.v->'facts' ELSE '[]'::jsonb END) f
        WHERE f.value->>'id' IN(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) ORDER BY title,id,revision DESC`)).rows
      const result=[]
      for(const row of facts){
        const evidence=await collectEditorialSources(tx,{organization:org,title:row.claim,body:'',category:''},4)
        const checks=compareSources([{excerpt:row.claim},...evidence])
        result.push({...row,evidence,checks,dependencies:dependencies.filter(d=>d.fact===row.id)})
      }
      return result
    })
  })
}
