import {randomBytes, randomUUID} from 'node:crypto'
import {link, readFile, unlink, writeFile} from 'node:fs/promises'

const template = await readFile(new URL('../.env.example', import.meta.url), 'utf8')
const password = randomBytes(32).toString('hex')
const values = {
  POSTGRES_PASSWORD: password,
  DATABASE_URL: 'postgresql://editor:' + password + '@db:5432/editor',
  BOOTSTRAP_KEY: randomBytes(32).toString('hex'),
}
let config = template
for (const [name, value] of Object.entries(values)) {
  const placeholder = new RegExp('^' + name + '=(?=\\r?$)', 'm')
  if (!placeholder.test(config)) throw new Error('В примере настроек отсутствует пустое поле ' + name)
  config = config.replace(placeholder, name + '=' + value)
}

const local = new URL('../.env', import.meta.url)
const temporary = new URL('../.env.' + randomUUID(), import.meta.url)
await writeFile(temporary, config, {flag: 'wx', mode: 0o600})
try {
  await link(temporary, local)
  console.log('Созданы локальные настройки. Ключ для первого входа указан в BOOTSTRAP_KEY файла .env.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('Файл .env уже существует. Сохранены текущие настройки.')
} finally {
  await unlink(temporary)
}
