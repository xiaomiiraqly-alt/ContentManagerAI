import {channelNetwork} from './channel-address.js'
export const editorialFields = {
  profile: {
    shortName:'Сокращённое название', powers:'Полномочия', description:'Деятельность',
    audience:'Целевая аудитория', policy:'Редакционная политика', tone:'Стиль и тон',
    formatting:'Оформление текста', emoji:'Правила эмодзи', required:'Обязательные формулировки',
    forbidden:'Запрещённые формулировки', hashtags:'Фирменные хештеги', mentions:'Упоминания',
    examples:'Ссылки на утверждённые примеры', signature:'Подпись', contacts:'Контакты',
    palette:'Основной фирменный цвет',paletteText:'Фирменный цвет текста',paletteAccent:'Акцент палитры',externalSearch:'Разрешение внешнего поиска',videoIntro:'Вступление для видео', logo:'Логотип', brandbook:'Брендбук'
  },
  channel:{
    formatting:'Правила оформления', hashtags:'Обязательные хештеги', formats:'Допустимые расширения через пробел',
    maxLength:'Максимум символов', maxFiles:'Максимум вложений', schedule:'Предпочтительное расписание',
    signature:'Подпись', logo:'Логотип'
  },
  layer:{
    policy:'Неизменяемые редакционные требования', formatting:'Оформление', structure:'Текстовая схема',
    required:'Обязательные блоки', optional:'Необязательные поля', heading:'Заголовок', paragraphs:'Абзацы',
    emoji:'Эмодзи', hashtags:'Хештеги', signature:'Подпись', contacts:'Контакты',
    sourceRequired:'Обязательный источник',sources:'Требования к источникам', media:'Визуальное сопровождение', examples:'Примеры',
    instructions:'Инструкция ИИ', maxLength:'Максимум символов'
  },
  rubric:{
    description:'Описание', color:'Цвет', icon:'Иконка', channels:'Допустимые площадки через пробел',
    frequency:'Рекомендуемая частота', interval:'Минимальный интервал в днях', priority:'Приоритет',
    season:'Сезонность', schedule:'Предпочтительные дни и время', hashtags:'Обязательные хештеги',
    facts:'Минимум подтверждённых фактов', media:'Минимум вложений', instructions:'Инструкция ИИ',
    approval:'Согласование', visual:'Требования к визуальному оформлению'
  },
  idea:{
    season:'Сезонность',priority:'Приоритет',origin:'Источник идеи',stage:'Статус разработки'
  }
}

export const setupSteps = {
  profile:'Профиль, политика и оформление', channels:'Каналы и проверка реквизитов',
  providers:'Поставщики ИИ и проверка подключения', models:'Модели и лимиты',
  catalog:'Рубрики и шаблоны', archive:'Импорт архива', planning:'Матрица и регулярные публикации',
  staff:'Ответственные сотрудники и согласование', generation:'Пробная генерация', placement:'Разрешённая пробная публикация'
}

export function inheritedRules(layers) {
  const values={}, conflicts=[], policies=[]
  for(const [scope,row] of layers){
    for(const [key,value] of Object.entries(row||{})){
      if(!value)continue
      if(key==='policy'){policies.push(value);continue}
      if(values[key] && values[key]!==value)conflicts.push({scope,key,previous:values[key],value})
      values[key]=value
    }
  }
  if(policies.length)values.policy=[...new Set(policies)].join('\n')
  return {values,conflicts}
}

export function versionWarnings(post,platform,text,files,channel={},rubric={}){
  const messages=[]
  const limits={telegram:[files.length?1024:4096,10],max:[4000,12],vk:[15895,10]}
  const [characters,attachments]=limits[channelNetwork(platform)]||[Infinity,Infinity]
  const max=Math.min(Number(channel.maxLength)||Infinity,characters)
  if(Array.from(text).length>max)messages.push('Превышен допустимый объём: '+max+' символов.')
  if(files.length>Math.min(channel.maxFiles===''?Infinity:Number(channel.maxFiles ?? Infinity),attachments))messages.push('Слишком много вложений.')
  const mediaKinds=files.map(file=>{
    if(!file.name || file.variantOf || /\.(?:png|jpe?g)$/i.test(file.name))return 'photo'
    if(/\.mp4$/i.test(file.name))return 'video'
    return 'document'
  })
  const docs=mediaKinds.filter(k=>k==='document').length
  if(platform!=='vk' && docs && docs<files.length)messages.push('Для автоматической отправки документы нужно отделить от фотографий и видео.')
  if(platform==='max' && docs>1)messages.push('В одну автоматическую публикацию MAX можно включить один документ.')
  if(files.some(f=>/\.(?:webp|gif|tiff?|bmp|avif)$/i.test(f.name||'')))messages.push('Для автоматической отправки в качестве фотографии используйте PNG или JPEG.')
  const allowed=(channel.formats||'').toLowerCase().split(/[ ,]+/).filter(Boolean)
  if(allowed.length && files.some(f=>f.name&&!allowed.includes(f.name.split('.').pop().toLowerCase())))messages.push('Тип вложения отсутствует в списке форматов канала.')
  for(const tag of [channel.hashtags,rubric.hashtags].filter(Boolean).join(' ').split(/\s+/).filter(Boolean))
    if(!text.includes(tag))messages.push('Отсутствует обязательный хештег '+tag)
  if(/<\/?[a-z][^>]*>/i.test(text))messages.push('HTML-разметка может быть выведена как обычный текст.')
  if(post.strictStructure?.sections && !matchesStructure(text,post.strictStructure.sections))
    messages.push('Текст не соблюдает последовательность и заполнение разделов строгой схемы.')
  if(/\{[^{}]+\}|\[Заполнить[^\]]*\]/i.test(text))messages.push('Остались незаполненные поля шаблона.')
  if(rubric.channels && !rubric.channels.split(/[ ,]+/).includes(platform))messages.push('Площадка не разрешена для рубрики.')
  if(Number(rubric.facts)>(post.facts||[]).filter(f=>f.verified).length)messages.push('Недостаточно подтверждённых фактов по требованиям рубрики.')
  if(Number(rubric.media)>files.length)messages.push('Недостаточно вложений по требованиям рубрики.')
  return messages
}

export function adaptationChanges(source,versions,facts=[]){
  const numbers=text=>[...String(text).matchAll(/(?<![\p{L}\p{N}])\d+(?:[.,:/-]\d+)*(?![\p{L}\p{N}])/gu)].map(m=>m[0])
  const names=text=>[...String(text).matchAll(/(?<![\p{L}])(?:[А-ЯЁA-Z][а-яёa-z]+(?:[ -][А-ЯЁA-Z][а-яёa-z]+)+|[А-ЯЁA-Z]{2,})(?![\p{L}])/gu)].map(m=>m[0])
  const fixed=[...new Set([...names(source),...numbers(source),...(source.match(/«[^»]+»/g)||[]),
    ...facts.filter(f=>f.verified&&f.claim?.trim()).flatMap(f=>[...names(f.claim),...numbers(f.claim),...(f.claim.match(/«[^»]+»/g)||[])])])]
  const validNumbers=new Set(fixed.filter(v=>/^\d/.test(v)))
  return Object.entries(versions).flatMap(([channel,text])=>{
    const present=new Set(numbers(text))
    const missing=fixed.filter(v=>/^\d/.test(v)?!present.has(v):!text.includes(v))
    const added=[...present].filter(n=>!validNumbers.has(n))
    return missing.length||added.length?[{channel,missing,added}]:[]
  })
}

export function matchesStructure(text,sections){
  const lines=String(text).split(/\r?\n/).map(x=>x.trim())
  let previous=-1
  for(const name of sections){
    const index=lines.indexOf(name,previous+1)
    if(index<0 || previous>=0&&!lines.slice(previous+1,index).some(Boolean))return false
    previous=index
  }
  return previous>=0 && lines.slice(previous+1).some(Boolean) && !/\[Заполнить[^\]]*\]/i.test(text)
}
