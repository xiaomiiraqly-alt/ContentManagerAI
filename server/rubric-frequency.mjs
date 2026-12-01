import {sql} from 'drizzle-orm'

export async function checkRubricFrequency(tx,org,id,post,fail){
  if(!post.tag||!post.date)return
  const spec=(await tx.execute(sql`SELECT details FROM editorial_rubrics WHERE org_id=${org} AND name=${post.tag} FOR UPDATE`)).rows[0]?.details
  const minimum=Number(spec?.interval),weekly=Number(spec?.frequency)
  if(!(minimum>0||weekly>0))return
  const metrics=(await tx.execute(sql`SELECT count(*) FILTER(WHERE date_trunc('week',planned_on::timestamp)=date_trunc('week',${post.date}::timestamp)) AS week,
    min(abs(planned_on-${post.date}::date)) AS gap FROM materials WHERE org_id=${org} AND id<>${id} AND content->>'tag'=${post.tag}
    AND content->>'status' IN ('review','ready','published') AND planned_on IS NOT NULL`)).rows[0]
  if(minimum>0 && metrics.gap!==null && Number(metrics.gap)<minimum)fail(409,'До соседней публикации рубрики меньше установленного интервала в '+minimum+' дней.')
  return weekly>0 && Number(metrics.week)>=weekly?'Рекомендуемая частота рубрики за неделю достигнута ('+metrics.week+'/'+weekly+').':null
}
