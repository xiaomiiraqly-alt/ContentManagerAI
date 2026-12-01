export function seriesBody(rule,date) {
  if(!rule.body_template) return ''
  const values={название:rule.title,рубрика:rule.tag,дата:date.split('-').reverse().join('.'),время:rule.post_time || ''}
  return rule.body_template.replace(/\{(название|рубрика|дата|время)\}/g,(_,key)=>values[key])
}
