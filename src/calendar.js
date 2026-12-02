import {channelNetwork} from './channel-address.js'
export const platforms = { telegram: 'Telegram', instagram: 'Instagram', vk: 'VK', youtube: 'YouTube', tiktok: 'TikTok', rutube: 'Rutube', ok: 'Одноклассники', max: 'Макс' }
export const statuses = { draft: 'Черновик', review: 'На проверке', ready: 'Готов', published: 'Опубликован' }
export const organizations = {
  parks: 'ГАУ ХО «Объединение ООПТ»',
  ministry: 'Минприроды ХО',
  both: 'Оба учреждения',
}

export const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })
const month = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayMonth = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' })

export const todayKey = (instant=new Date()) => moscowDate.format(instant)
const moscowTime = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export const moscowMinute = instant => moscowTime.format(instant)
export const dateFromKey = (key) => new Date(key + 'T00:00:00Z')
export const keyFromDate = (date) => date.toISOString().slice(0, 10)
export const addDays = (date, days) => new Date(date.getTime() + days * 86_400_000)
export const firstOfMonth = (date, offset = 0) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1))
export const weekStart = (date) => addDays(date, -((date.getUTCDay() + 6) % 7))
export const formatDay = (date) => dayMonth.format(date)

export function calendarDays(date, view) {
  if (view === 'day') return [date]
  if (view === 'list') return Array.from({length: addDays(firstOfMonth(date,1),-1).getUTCDate()}, (_,index)=>addDays(firstOfMonth(date),index))
  const start = weekStart(view === 'week' ? date : firstOfMonth(date))
  const length = view === 'week' ? 7 :
    (weekStart(addDays(firstOfMonth(date, 1), -1)) - start) / (7 * 86_400_000) * 7 + 7
  return Array.from({ length }, (_, index) => addDays(start, index))
}

export function periodLabel(days, anchor, view) {
  if (view === 'day') return formatDay(anchor)+' '+anchor.getUTCFullYear()
  if (view === 'month' || view === 'list') return month.format(anchor).replace(/ г\.$/, '')
  const first = days[0]
  const last = days[6]
  const start = first.getUTCFullYear() !== last.getUTCFullYear()
    ? formatDay(first) + ' ' + first.getUTCFullYear()
    : first.getUTCMonth() === last.getUTCMonth() ? first.getUTCDate() : formatDay(first)
  return start + ' — ' + formatDay(last) + ' ' + last.getUTCFullYear()
}

export function examplePosts(today) {
  const start = weekStart(dateFromKey(today))
  const examples = [
    [0, '09:00', 'telegram', 'Фото недели: зимнее утро в заказнике', 'Фотодневник', 'published', 'parks'],
    [0, '14:30', 'vk', 'Итоги экологической акции', 'Новости', 'ready', 'ministry'],
    [1, '11:00', 'max', 'Куда отправиться на прогулку в выходные', 'Маршруты', 'ready', 'parks'],
    [2, '10:00', 'telegram', 'Как помочь птицам зимой', 'Экопросвещение', 'draft', 'both'],
    [3, '12:00', 'vk', 'Зимний учёт животных в заказниках', 'ООПТ', 'draft', 'parks'],
    [3, '16:00', 'max', 'Ответы на вопросы о раздельном сборе', 'Экопросвещение', 'ready', 'ministry'],
    [4, '10:30', 'telegram', 'Главное за неделю', 'Дайджест', 'draft', 'both'],
    [6, '12:00', 'vk', 'Один день из жизни инспектора', 'Люди и природа', 'draft', 'parks'],
    [null, '', 'telegram', 'Следы животных на снегу', 'Экопросвещение', 'draft', 'parks'],
    [null, '', 'vk', 'Почему важно сохранять водно-болотные угодья', 'ООПТ', 'draft', 'both'],
    [null, '', 'max', 'Что происходит с ёлками после праздников', 'Экопросвещение', 'draft', 'ministry'],
  ]
  return examples.map(([day, time, platform, title, tag, status, organization], index) => ({
    id: 'example-' + index, title, tag, status, organization, platform, time, body: '',
    date: day === null ? '' : keyFromDate(addDays(start, day)),
  }))
}

export function channelLabel(channel){
  const platform=platforms[channelNetwork(channel.platform)] || channel.platform
  return channel.display_name ? channel.display_name+' · '+platform : platform
}
