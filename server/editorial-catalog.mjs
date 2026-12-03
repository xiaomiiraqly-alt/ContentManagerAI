import {organizationProfile,trialEvidence} from './editorial-policy.mjs'
import {requireOrganizationOwner,requireWorkspaceOwner} from './owner-access.mjs'
import {publicationText,plainText} from '../src/editor-data.js'
import {registerIdeaRegister} from './idea-register.mjs'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {editorialFields,setupSteps,inheritedRules,matchesStructure} from '../src/editorial-fields.js'

const text=z.string().trim().max(2000)
const number=(max)=>z.string().regex(/^$|^\d{1,6}$/).refine(v=>!v||Number(v)<=max)
const kindSchema=(kind)=>z.strictObject(Object.fromEntries(Object.keys(editorialFields[kind]).map(key=>{
  let field=text
  if(['maxLength','maxFiles','facts','media','interval'].includes(key))field=number(key==='maxLength'?100000:365)
  if(['logo','brandbook'].includes(key))field=z.union([z.literal(''),z.uuid()])
  if(['palette','paletteText','paletteAccent','color'].includes(key))field=z.string().regex(/^$|^#[\da-f]{6}$/i)
  if(key==='externalSearch')field=z.enum(['','deny','allow'])
  if(key==='sourceRequired')field=z.enum(['','yes'])
  if(key==='approval')field=z.enum(['','review'])
  return [key,field.optional()]
})))
export const rubricSchema=kindSchema('rubric')
const schemas={profile:kindSchema('profile'),channel:kindSchema('channel'),layer:kindSchema('layer'),
  setup:z.strictObject({...Object.fromEntries(Object.keys(setupSteps).map(k=>[k,z.enum(['done','later']).optional()])),generationProof:z.uuid().optional(),placementProof:z.uuid().optional()})}
const locator=z.object({kind:z.enum(['profile','channel','layer','setup']),scope:z.string().max(200).default('')})
const write=z.object({revision:z.number().int().nonnegative(),value:z.unknown()})
async function latest(db,org){
  const settings=(await db.execute(sql`SELECT DISTINCT ON(kind,scope) kind,scope,value,revision FROM editorial_settings
    WHERE org_id=${org} ORDER BY kind,scope,revision DESC`)).rows
  const global=(await db.execute(sql`SELECT value,revision FROM workspace_editorial_rules ORDER BY revision DESC LIMIT 1`)).rows[0]
  if(global)settings.push({...global,kind:'layer',scope:'workspace'})
  return settings
}
export function catalogContext(settings,tag,platform){
  const get=(kind,scope)=>settings.find(s=>s.kind===kind && s.scope===scope)?.value
  return inheritedRules([['workspace',get('layer','workspace')],['organization',get('layer','organization')],
    ['rubric',get('layer','rubric:'+tag)],['channel',get('layer','channel:'+platform)]])
}
export async function productionContext(db,org,tag,platforms){
  const settings=await latest(db,org)
  const rubric=(await db.execute(sql`SELECT details FROM editorial_rubrics WHERE org_id=${org} AND name=${tag||''}`)).rows[0]?.details||{}
  const profile=settings.find(s=>s.kind==='profile')?.value||{}
  const scopes=(platforms||[]).map(p=>catalogContext(settings,tag,p).values.structure).filter(Boolean)
  const structures=scopes.length?(await db.execute(sql`SELECT title,sections FROM editorial_structures WHERE title IN (SELECT jsonb_array_elements_text(${JSON.stringify(scopes)}::jsonb))`)).rows:[]
  const groups=[['Схемы',Object.fromEntries(structures.map(s=>[s.title,s.sections.join(' → ')]))],['Профиль',profile],['Рубрика',rubric],...(platforms||[]).flatMap(p=>[[p,catalogContext(settings,tag,p).values],[p,settings.find(s=>s.kind==='channel'&&s.scope===p)?.value||{}]])]
  return groups.flatMap(([label,group])=>Object.entries(group).filter(([k,v])=>v && !['logo','brandbook','palette','color','icon'].includes(k))
    .map(([k,v])=>label+' · '+(editorialFields.profile[k]||editorialFields.layer[k]||editorialFields.rubric[k]||editorialFields.channel[k]||k)+': '+v)).join('\n')
}
async function editorialModel(...args){const {runEditorialAi}=await import('./editorial-ai.mjs');return runEditorialAi(...args)}

export function registerEditorialCatalog(app,db,user,fail,runModel=editorialModel){
  registerIdeaRegister(app,db,user,fail)
  const base='/api/organizations/:id/editorial-catalog'
  async function access(db,req,admin=false){
    const actor=await user(req),org=z.string().max(120).parse(req.params.id)
    const row=(await db.execute(sql`SELECT role FROM memberships WHERE org_id=${org} AND user_id=${actor.id} FOR SHARE`)).rows[0]
    if(!row||admin && row.role!=='admin')fail(403,'Недостаточно прав организации.')
    return {actor,org}
  }
  app.get(base,async req=>{
    const {org}=await access(db,req)
    return {settings:await latest(db,org),structures:(await db.execute(sql`SELECT title,sections FROM editorial_structures ORDER BY title`)).rows}
  })
  app.get(base+'/trials',async req=>{
    const actor=await user(req),org=req.params.id,type=z.enum(['generation','placement']).parse(req.query.type)
    return db.transaction(async tx=>{
      await requireOrganizationOwner(tx,actor,org,fail)
      return trialEvidence(tx,org,type)
    })
  })
  app.post(base+'/structure-fill',async(req,res)=>{
    const {org,actor}=await access(db,req)
    const input=z.strictObject({title:z.string().min(1).max(180),structure:z.string().max(180),
      category:z.string().max(120),platform:z.string().max(64),source:z.string().trim().min(1).max(30000)}).parse(req.body)
    const accessRow=(await db.execute(sql`SELECT 1 FROM memberships m JOIN channels c USING(org_id)
      WHERE m.org_id=${org} AND m.user_id=${actor.id} AND m.role IN ('editor','admin','approver') AND c.platform=${input.platform}`)).rows[0]
    if(!accessRow)fail(403,'Недостаточно прав для работы с текстом канала.')
    const structure=(await db.execute(sql`SELECT sections FROM editorial_structures WHERE title=${input.structure}`)).rows[0]
    if(!structure)fail(422,'Выберите существующую схему.')
    const instruction='Заполни разделы '+JSON.stringify(structure.sections)+' исключительно точными непрерывными цитатами из исходного текста. Для отсутствующих сведений оставь пустую строку. Верни внутри поля text строку JSON с ключами, точно совпадающими с названиями разделов.'
    const output=await runModel(db,actor,{organization:org,action:'revise',title:input.title,category:input.category,
      channels:[input.platform],body:input.source,evidence:[],allowExternal:false},{previewPrompt:{draft:true,instruction}})
    if(!output.data||output.status!==200)return res.code(output.status||503).send({error:output.error||'Модель сейчас недоступна.'})
    let fields
    try{fields=JSON.parse(output.data.text)}catch{fail(422,'Модель не вернула поля схемы. Сохраните собственные значения или повторите запрос.')}
    if(!fields||Array.isArray(fields)||typeof fields!=='object')fail(422,'Проверьте ответ модели.')
    return {answers:Object.fromEntries(structure.sections.filter(name=>typeof fields[name]==='string'&&fields[name].trim()&&input.source.includes(fields[name])).map(name=>[name,fields[name]]))}
  })
  app.put(base,async req=>db.transaction(async tx=>{
    const {org,actor}=await access(tx,req,true)
    const {kind,scope}=locator.parse(req.query),{revision,value:raw}=write.parse(req.body)
    const value=schemas[kind].parse(raw)
    if(kind==='profile'){
      const previous=(await organizationProfile(tx,org)).value.externalSearch
      if(Object.hasOwn(value,'externalSearch')){
        if(value.externalSearch!==(previous||''))await requireOrganizationOwner(tx,actor,org,fail)
      }else if(previous)value.externalSearch=previous
    }
    if(kind==='setup'){
      await requireOrganizationOwner(tx,actor,org,fail)
      for(const type of ['generation','placement']){
        const proof=type+'Proof'
        if(value[type]!=='done'){delete value[proof];continue}
        if(!value[proof]||!(await trialEvidence(tx,org,type,value[proof])).length)fail(422,'Выберите подтверждённый результат пробной операции этой организации.')
      }
    }
    const global=kind==='layer' && scope==='workspace'
    if(global){
      await requireWorkspaceOwner(tx,actor,fail)
    }else if(kind==='channel'||kind==='layer'&&scope.startsWith('channel:')){
      const channel=kind==='channel'?scope:scope.slice(8)
      if(!(await tx.execute(sql`SELECT 1 FROM channels WHERE org_id=${org} AND platform=${channel}`)).rowCount)fail(422,'Выберите канал организации.')
    }else if(kind==='layer'&&scope.startsWith('rubric:')){
      if(!(await tx.execute(sql`SELECT 1 FROM editorial_rubrics WHERE org_id=${org} AND name=${scope.slice(7)}`)).rowCount)fail(422,'Рубрика недоступна.')
    }else if(scope!==(kind==='layer'?'organization':''))fail(422,'Проверьте область настроек.')
    for(const id of [value.logo,value.brandbook].filter(Boolean)){
      if(!(await tx.execute(sql`SELECT 1 FROM assets WHERE org_id=${org} AND id=${id} AND state NOT IN ('infected','rejected')`)).rowCount)fail(422,'Файл недоступен организации.')
    }
    const result=global?await tx.execute(sql`INSERT INTO workspace_editorial_rules(revision,value,changed_by)
      SELECT ${revision+1},${JSON.stringify(value)}::jsonb,${actor.id} WHERE (SELECT COALESCE(max(revision),0) FROM workspace_editorial_rules)=${revision}
      ON CONFLICT DO NOTHING RETURNING revision`):
      await tx.execute(sql`INSERT INTO editorial_settings(org_id,kind,scope,revision,value,changed_by)
      SELECT ${org},${kind},${scope},${revision+1},${JSON.stringify(value)}::jsonb,${actor.id}
      WHERE (SELECT COALESCE(max(revision),0) FROM editorial_settings WHERE org_id=${org} AND kind=${kind} AND scope=${scope})=${revision}
      ON CONFLICT DO NOTHING RETURNING revision`)
    if(!result.rowCount)fail(409,'Настройки изменились. Обновите данные перед сохранением.')
    return {kind,scope,value,revision:revision+1}
  }))
  app.get(base+'/layouts',async req=>{
    const {org}=await access(db,req),q=z.object({platform:z.string(),scope:z.string().default('')}).parse(req.query)
    return (await db.execute(sql`SELECT revision,layout,tag,saved_at FROM channel_layout_editions WHERE org_id=${org}
      AND platform=${q.platform} AND scope=${q.scope} ORDER BY revision DESC`)).rows
  })
  app.get('/api/posts/:id/text-editions',async req=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id),before=z.coerce.number().int().positive().default(2147483647).parse(req.query.before)
    const visible=(await db.execute(sql`SELECT p.org_id FROM materials p JOIN memberships m ON m.org_id=p.org_id WHERE p.id=${id} AND m.user_id=${actor.id}`)).rows[0]
    if(!visible)fail(404,'Материал недоступен.')
    return (await db.execute(sql`SELECT revision,snapshot,saved_at FROM material_text_editions WHERE material_id=${id} AND org_id=${visible.org_id} AND revision<${before} ORDER BY revision DESC LIMIT 20`)).rows
  })
}

export async function checkRubricRelease(tx,org,post,action,fail){
  const settings=await latest(tx,org)
  for(const key of post.platforms){
    const rules=catalogContext(settings,post.tag,key).values
    if(rules.sourceRequired==='yes' && !(post.sources||[]).some(s=>s.excerpt?.trim() && (s.url||s.knowledgeRef||s.snapshotId)))fail(422,'Правила выпуска требуют источника с выдержкой и ссылкой.')
    const content=plainText(publicationText(post,key))
    if(Number(rules.maxLength)>0&&Array.from(content).length>Number(rules.maxLength))fail(422,'Версия превышает установленный шаблоном предел '+rules.maxLength+' символов.')
  }
  if(post.strictStructure){
    const structure=(await tx.execute(sql`SELECT sections FROM editorial_structures WHERE title=${post.strictStructure.title}`)).rows[0]
    if(!structure)fail(422,'Выберите существующую обязательную схему.')
    for(const platform of post.platforms){
      if(!matchesStructure(post.versions?.[platform]??post.body,structure.sections))
        fail(422,'Заполните все разделы схемы в установленном порядке для '+platform+'.')
    }
  }
  const found=(await tx.execute(sql`SELECT details FROM editorial_rubrics WHERE org_id=${org} AND name=${post.tag||''} FOR SHARE`)).rows[0]
  if(!found)return
  const rules=found.details||{}
  if(rules.approval==='review'&&action==='mark_ready')fail(409,'Рубрика требует передачи на проверку.')
  if(Number(rules.facts)>(post.facts||[]).filter(f=>f.verified&&f.sourceId).length)fail(422,'Заполните подтверждённые факты рубрики.')
  const allowed=(rules.channels||'').split(/[ ,]+/).filter(Boolean)
  for(const p of post.platforms){
    if(allowed.length&&!allowed.includes(p))fail(422,'Рубрика не допускает площадку '+p+'.')
    const attachments=new Set((post.channelFiles?.[p]||[]).map(f=>f.variantOf||f.id))
    if(post.imageAssetId||post.image)attachments.add(post.imageAssetId||'inline')
    if(Number(rules.media)>attachments.size)fail(422,'Для рубрики недостаточно вложений в '+p+'.')
  }
}
