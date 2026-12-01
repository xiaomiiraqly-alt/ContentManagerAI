import {channelNetwork} from './channel-address.js'
export const categories = ['Новости', 'Экопросвещение', 'ООПТ', 'Фотодневник', 'Маршруты', 'Дайджест', 'Люди и природа']
export const defaultTemplate = '{заголовок}\n\n{текст}\n\n{тег} {хештеги}'
export const templateKey = 'press-content-templates-v1'
export const platformStyles = {
  telegram: 'Короткие абзацы, важное в начале.',
  instagram: 'Начни с короткой фразы, которая дополняет изображение.',
  vk: 'Дай читателю контекст и используй читаемые абзацы.',
  youtube: 'Напиши описание к ролику. Самое важное — в первых строках.',
  tiktok: 'Напиши короткую подпись к ролику.',
  max: 'Напиши лаконичное сообщение для канала.',
}

export function postPlatforms(post) {
  return post.platforms?.length ? post.platforms : [post.platform || 'telegram']
}

export function templateFor(templates, platform, category) {
  return templates[platform]?.[category] ?? templates[platform]?.[''] ?? { layout: defaultTemplate, tag: '' }
}

export function categoryTag(category) {
  const value = category.replace(/[^\p{L}\p{N}_]+/gu, '')
  return value ? '#' + value : ''
}

export function renderTemplate(template, title, body, category, hashtags, signature = '') {
  const values = { заголовок: title, текст: body, тег: template.tag.trim() || categoryTag(category), хештеги: hashtags, подпись: signature }
  return template.layout.replace(/\{(заголовок|текст|тег|хештеги|подпись)\}/g, (_, key) => values[key]).trim()
}

export function seriesLayout(post,platform) {
  const layout=post.seriesLayouts?.[platform]
  return layout && layout.org_id===post.organization && typeof layout.layout==='string' && typeof layout.tag==='string' ? layout : null
}

function basePublicationText(post, platform) {
  const layout=seriesLayout(post,platform)
  if(layout && post.versions?.[platform]==null) return renderTemplate(layout,post.title || '',post.body || '',post.tag || '',post.hashtags || '',post.rubricSignature)
  return post.versions?.[platform] ?? [post.title?.trim(),post.body,post.rubricSignature,post.hashtags].filter(Boolean).join('\n\n')
}

export function effectivePlatformFiles(post,platform){
  const files=post.channelFiles?.[platform]??[]
  const replaced=new Set(files.map(file=>file.variantOf).filter(Boolean))
  const common=post.imageAssetId && !replaced.has(post.imageAssetId)?[{id:post.imageAssetId}]:[]
  return [...common,...files.filter(file=>!replaced.has(file.id))]
}

export function publicationText(post,platform) {
  const text=basePublicationText(post,platform)
  if(!['max','vk'].includes(channelNetwork(platform)))return text
  const captions=effectivePlatformFiles(post,platform).map(file=>file.caption)
  return [text,...captions].filter(Boolean).join('\n\n')
}

export function telegramCaption(text,caption) {
  return [text,caption].filter(Boolean).join('\n\n')
}

export function plainText(value) {
  return value.replace(/\*\*([^*\n]+)\*\*|_([^_\n]+)_/g, (_, bold, italic) => bold ?? italic)
}

export async function resizeImage(file) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error('Выберите PNG, JPEG, WebP, GIF или AVIF размером до 20 МБ.')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', .82)
  } finally {
    bitmap.close()
  }
}
export const materialFormats = ['Новость', 'Фотоотчёт', 'Научно-популярная публикация', 'Инфографика', 'Короткий видеоролик', 'Карточки']
