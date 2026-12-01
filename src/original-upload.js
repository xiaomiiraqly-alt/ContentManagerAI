import { api } from './Access'

const MiB = 1024 * 1024
export const originalSizeHint = 'Видео до 500 МБ, остальные файлы до 25 МБ'

function hashOriginal(file, onProgress) {
  const worker = new Worker(new URL('./original-hash.worker.js', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.digest) resolve(data.digest)
      else if (data.error) reject(new Error(data.error))
      else onProgress('Проверка файла «' + file.name + '» · ' + data.percent + '%')
    }
    worker.onerror = () => reject(new Error('Не удалось вычислить контрольную сумму оригинала.'))
    worker.postMessage(file)
  }).finally(() => worker.terminate())
}

function readSmallOriginal(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function sendChunk(path, offset, bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  const response = await fetch('/api' + path + '/chunks?offset=' + offset, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/octet-stream',
      'x-editor-request': '1',
      'x-chunk-sha256': sha256,
    },
    body: bytes,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'Не удалось передать часть файла.'), { status: response.status })
  return result
}

export async function uploadOriginal(file, org, onProgress = () => {}) {
  const isVideo = /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name)
  const limit = isVideo ? 500 : 25
  if (file.size > limit * MiB) throw new Error('Максимальный размер файла — ' + limit + ' МБ.')
  if (file.size <= 20 * MiB) {
    return api('/assets', 'POST', { org, name: file.name, base64: await readSmallOriginal(file) })
  }

  const sha256 = await hashOriginal(file, onProgress)
  try {
    let status = await api('/asset-uploads', 'POST', { org, name: file.name, bytes: file.size, sha256 })
    const path = '/asset-uploads/' + status.id
    if (!Number.isSafeInteger(status.chunkSize) || status.chunkSize <= 0 || status.chunkSize > 4 * MiB ||
        !Number.isSafeInteger(status.offset) || status.offset < 0 || status.offset > file.size) {
      throw new Error('Сервер вернул некорректные параметры загрузки.')
    }
    const chunkSize = status.chunkSize
    while (status.offset < file.size) {
      const start = status.offset
      const end = Math.min(start + chunkSize, file.size)
      onProgress('Загрузка «' + file.name + '» · ' + Math.floor(start * 100 / file.size) + '%')
      const bytes = await file.slice(start, end).arrayBuffer()
      status = await sendChunk(path, start, bytes)
      if (status.offset !== end) throw new Error('Сервер не подтвердил сохранение части файла.')
    }
    onProgress('Проверка загруженного оригинала «' + file.name + '»…')
    return await api(path + '/complete', 'POST', {})
  } catch (error) {
    if (error instanceof TypeError || error.status === 409 || error.status === 429 || (error.status >= 500 && error.status !== 507)) {
      throw new Error('Загрузка прервана. Выберите тот же файл и повторите загрузку. Сервер продолжит с сохранённой части.')
    }
    throw error
  }
}
