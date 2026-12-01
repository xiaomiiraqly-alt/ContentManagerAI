import { addDays, dateFromKey, firstOfMonth, keyFromDate, weekStart, platforms } from './calendar.js'
import { postPlatforms } from './editor-data.js'

export function monthRange(date, offset = 0) {
  const anchor = dateFromKey(date)
  return {
    start: keyFromDate(firstOfMonth(anchor, offset)),
    end: keyFromDate(addDays(firstOfMonth(anchor, offset + 1), -1)),
  }
}

export function reportRange(today,preset){
  const anchor=dateFromKey(today)
  if(preset==='week'){
    const start=weekStart(anchor)
    return {start:keyFromDate(start),end:keyFromDate(addDays(start,6))}
  }
  if(preset==='quarter' || preset==='year'){
    const months=preset==='quarter'?3:12
    const start=firstOfMonth(anchor,-(anchor.getUTCMonth()%months))
    return {start:keyFromDate(start),end:keyFromDate(addDays(firstOfMonth(start,months),-1))}
  }
  return monthRange(today,preset==='previous'?-1:0)
}

function tally(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function rank(map) {
  return [...map].sort(([first, a], [second, b]) => b - a || first.localeCompare(second, 'ru'))
}

function calendarStatus(post,today,minute) {
  if(post.status==='published') return 'published'
  const late=post.date<today || (post.date===today && post.time && post.time<minute)
  return late ? 'missed' : 'planned'
}

export function summarizePosts(posts, { start, end }, today, minute) {
  const statuses = { planned: 0, published: 0, missed: 0 }
  const channels = new Map()
  const rubrics = new Map()
  const inPeriod = posts.filter(({ date }) => date && date >= start && date <= end)

  for (const post of inPeriod) {
    statuses[calendarStatus(post,today,minute)]++
    for (const channel of new Set(postPlatforms(post))) {
      if (Object.hasOwn(platforms, channel)) tally(channels, channel)
    }
    tally(rubrics, post.tag || 'Без рубрики')
  }
  return { statuses, channels: rank(channels), rubrics: rank(rubrics), inPeriod }
}

export function publicationHours(posts, platform) {
  const cells = Array.from({ length: 7 }, () => Array(24).fill(0))
  let total = 0
  let untimed = 0
  for (const post of posts) {
    if (!post.date || post.status !== 'published' || (platform !== 'all' && !postPlatforms(post).includes(platform))) continue
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(post.time)) {
      untimed++
      continue
    }
    const day = (dateFromKey(post.date).getUTCDay() + 6) % 7
    const hour = Number(post.time.slice(0, 2))
    cells[day][hour]++
    total++
  }
  const maximum = Math.max(0, ...cells.flat())
  const peaks = maximum ? cells.flatMap((row, day) => row.flatMap((count, hour) => count === maximum ? [{ day, hour }] : [])) : []
  return { cells, maximum, peaks, total, untimed }
}

export function publicationStreaks(posts, today, minute) {
  let missedToday=false
  const days = new Map()
  for (const post of posts) {
    if (!post.date || post.date > today) continue
    if(post.date===today && calendarStatus(post,today,minute)==='missed') missedToday=true
    days.set(post.date, (days.get(post.date) ?? true) && post.status === 'published')
  }
  const previousDay = (date) => keyFromDate(addDays(dateFromKey(date), -1))
  let current = 0
  let date = days.get(today) ? today : previousDay(today)
  while (!missedToday && days.get(date)) {
    current++
    date = previousDay(date)
  }

  const { start } = monthRange(today)
  let longest = 0
  let streak = 0
  for (date = start; date <= today; date = keyFromDate(addDays(dateFromKey(date), 1))) {
    streak = days.get(date) ? streak + 1 : 0
    longest = Math.max(longest, streak)
  }
  return { current, longest }
}
