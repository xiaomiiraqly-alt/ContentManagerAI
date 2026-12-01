import {contextLabels,editorialTasks} from '../src/editorial-tasks.js'
import {runEditorialAi} from './editorial-ai.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {operationInstructions} from '../src/editor-prompts.js'

const contract={
  required_context:z.array(z.enum(Object.keys(contextLabels))).max(6).default([]),
  result_sections:z.array(z.string().trim().min(1).max(80).refine(key=>!['__proto__','prototype','constructor'].includes(key))).max(12).refine(a=>new Set(a).size===a.length).default([])
}
const actions=Object.keys(operationInstructions).filter(action=>action!=='process-step')
const params=z.object({id:z.string(),action:z.enum(actions)})

export function registerEditorPrompts(app,db,user,fail){
  const path='/api/organizations/:id/editor-prompts/:action'
  async function authorize(tx,actor,org){
    const access=await tx.execute(sql`SELECT role FROM memberships WHERE org_id=${org} AND user_id=${actor.id} FOR SHARE`)
    if(access.rows[0]?.role!=='admin')fail(403,'Требуются права администратора организации')
  }
  app.post('/api/organizations/:id/ai-rules/corrections',async req=>{
    const actor=await user(req),org=z.string().parse(req.params.id)
    const correction=z.strictObject({revision:z.number().int().nonnegative(),before:z.string().trim().min(1).max(2000),
      after:z.string().trim().min(1).max(2000),rule:z.string().trim().min(1).max(1000)}).parse(req.body)
    const {revision,before,after,rule}=correction
    if(before===after)fail(422,'Введите изменённую формулировку.')
    return db.transaction(async tx=>{
      await authorize(tx,actor,org)
      await tx.execute(sql`SELECT id FROM organizations WHERE id=${org} FOR UPDATE`)
      const current=(await tx.execute(sql`SELECT revision,rule_text,correction FROM ai_editorial_rules
        WHERE org_id=${org} ORDER BY revision DESC LIMIT 1`)).rows[0]
      if(current?.revision===revision+1 && current.correction?.before===before && current.correction?.after===after &&
        current.correction?.rule===rule)return current
      if((current?.revision??0)!==revision)fail(409,'Правила изменились. Загрузите текущую версию.')
      const text=[current?.rule_text,rule].filter(Boolean).join('\n')
      if(text.length>4000)fail(422,'Сократите действующие правила перед добавлением нового.')
      return (await tx.execute(sql`INSERT INTO ai_editorial_rules(org_id,revision,rule_text,approved_by,correction)
        VALUES(${org},${revision+1},${text},${actor.id},${JSON.stringify({before,after,rule})}::jsonb)
        RETURNING revision,rule_text`)).rows[0]
    })
  })
  app.post(path+'/preview',async(req,res)=>{
    const actor=await user(req),{id,action}=params.parse(req.params)
    const {revision,instruction,title,body,required_context,result_sections}=z.strictObject({...contract,revision:z.number().int().nonnegative().optional(),
      instruction:z.string().trim().min(1).max(4000).optional(),title:z.string().trim().min(1).max(180),
      body:z.string().trim().min(1).max(30000)}).refine(v=>(v.revision===undefined)!==(v.instruction===undefined)).parse(req.body)
    const selected=await db.transaction(async tx=>{
      await authorize(tx,actor,id)
      if(instruction)return {draft:true,instruction,required_context,result_sections}
      if(!revision)return {revision:0,instruction:operationInstructions[action]}
      const version=(await tx.execute(sql`SELECT revision,instruction,required_context,result_sections FROM editorial_prompt_versions
        WHERE org_id=${id} AND action=${action} AND revision=${revision}`)).rows[0]
      if(!version)fail(404,'Версия промта недоступна.')
      return version
    })
    const reply=await runEditorialAi(db,actor,{organization:id,action,title,body,category:'',channels:['telegram'],
      evidence:[],allowExternal:false},{previewPrompt:selected})
    return res.code(reply.status).send(reply.data??{error:reply.error})
  })
  app.get(path,async req=>{
    const actor=await user(req),{id,action}=params.parse(req.params)
    const {before}=z.object({before:z.coerce.number().int().positive().optional()}).parse(req.query)
    return db.transaction(async tx=>{
      await authorize(tx,actor,id)
      const {rows}=await tx.execute(sql`SELECT p.revision,p.instruction,p.required_context,p.result_sections,p.approved_at,u.login
        FROM editorial_prompt_versions p JOIN users u ON u.id=p.approved_by
        WHERE org_id=${id} AND action=${action} AND ${before?sql`revision<${before}`:sql`true`}
        ORDER BY revision DESC LIMIT 20`)
      return {rows,base:operationInstructions[action]}
    })
  })
  app.put(path,async req=>{
    const actor=await user(req),{id,action}=params.parse(req.params)
    const {revision,instruction,required_context,result_sections}=z.object({...contract,revision:z.number().int().nonnegative(),instruction:z.string().trim().min(1).max(4000)}).parse(req.body)
    return db.transaction(async tx=>{
      await authorize(tx,actor,id)
      await tx.execute(sql`SELECT id FROM organizations WHERE id=${id} FOR UPDATE`)
      const current=(await tx.execute(sql`SELECT revision,instruction,required_context,result_sections FROM editorial_prompt_versions
        WHERE org_id=${id} AND action=${action} ORDER BY revision DESC LIMIT 1`)).rows[0]
      if(result_sections.length && !editorialTasks[action])fail(422,'У этой операции фиксированная схема ответа редактора.')
      if(current?.instruction===instruction && JSON.stringify(current.required_context)===JSON.stringify(required_context) && JSON.stringify(current.result_sections)===JSON.stringify(result_sections) && [revision,revision+1].includes(current.revision))return current
      if((current?.revision??0)!==revision)fail(409,'Промт изменился. Загрузите текущую версию.')
      return (await tx.execute(sql`INSERT INTO editorial_prompt_versions(org_id,action,revision,instruction,approved_by,required_context,result_sections)
        VALUES(${id},${action},${revision+1},${instruction},${actor.id},ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(required_context)}::jsonb)),ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(result_sections)}::jsonb))) RETURNING revision,instruction`)).rows[0]
    })
  })
}
