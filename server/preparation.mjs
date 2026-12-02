import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {stages} from '../src/preparation-stages.js'
const details=z.string().trim().max(4000)
export function validatePreparation(post){
  z.object({preparationStage:z.enum(stages.filter(s=>s!=='Опубликовано' && s!=='Готово к публикации')).optional(),
    releaseChecklist:z.array(z.strictObject({id:z.uuid(),title:z.string().trim().min(1).max(140),done:z.boolean()})).max(20)
      .refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length && !rows.some((r,i)=>r.done && rows.slice(0,i).some(s=>!s.done))).optional(),
    intakeDetails:z.strictObject({place:details.optional(),participants:details.optional(),result:details.optional(),comment:details.optional(),
      reference:z.union([z.literal(''),z.url({protocol:/^https?$/}).max(2048)]).optional()}).optional()}).parse(post)
}
export async function checkPreparation(post,fail,tx,id){
  if(tx && (await tx.execute(sql`SELECT 1 FROM material_approval_steps WHERE material_id=${id} AND approved_by IS NULL LIMIT 1`)).rowCount)
    fail(409,'Дождитесь выполнения назначенного маршрута согласования.')
  if(post.releaseChecklist?.some(s=>!s.done))fail(409,'Выполните шаги маршрута проверки перед согласованием.')
  if(post.sourceConflict?.trim())fail(409,'Проверьте изменения исходных фактов и снимите отметку о расхождении в редакторе.')
}
