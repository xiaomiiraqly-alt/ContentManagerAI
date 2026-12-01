export function findStyleExamples(original) {
  const lines=original.split(/\r?\n/).map(line=>line.trim()).filter(Boolean)
  const examples=[]
  const firstSentence=lines[0]?.match(/^[^.!?]{4,150}\?/)?.[0]
  if(firstSentence) examples.push({rule:'Начинайте материал с вопроса, на который отвечает публикация.',quote:firstSentence})
  const bullets=lines.filter(line=>/^([-–—•]|\d+[.)])\s+\S/.test(line))
  if(bullets.length>=2) examples.push({rule:'Оформляйте перечисление отдельным списком.',quote:bullets.slice(0,2).join('\n')})
  const last=lines.filter(line=>!line.startsWith('#')).at(-1)
  if(last && /^(?:узнайте|посмотрите|поделитесь|приходите|зарегистрируйтесь|напишите|расскажите|присоединяйтесь)(?:\s|[,:!])/iu.test(last))
    examples.push({rule:'Завершайте публикацию конкретным действием для читателя.',quote:last})
  const tags=lines.at(-1)
  if(tags && /^(?:#[\p{L}\p{N}_]+\s*)+$/u.test(tags))
    examples.push({rule:'Выносите тематические хештеги в отдельную строку в конце публикации.',quote:tags})
  return examples
}
export function summarizeChannelStyle(rows) {
  const groups=new Map()
  for(const row of rows) {
    for(const {rule,quote} of findStyleExamples(row.original_text)) {
      if(!groups.has(rule)) groups.set(rule,{rule,count:0,examples:[]})
      const group=groups.get(rule)
      group.count++
      if(group.examples.length<3) group.examples.push({quote,url:row.source_url,externalId:row.external_id})
    }
  }
  return {sample:rows.length,groups:[...groups.values()].sort((a,b)=>b.count-a.count)}
}
