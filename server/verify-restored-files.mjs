import { Client } from 'pg'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { lstat, stat } from 'node:fs/promises'

const {RESTORED_DATABASE_URL,RESTORED_FILE_ROOT}=process.env
if(!RESTORED_DATABASE_URL || !RESTORED_FILE_ROOT) throw new Error('Укажите RESTORED_DATABASE_URL и RESTORED_FILE_ROOT копии')
if(!(await stat(RESTORED_FILE_ROOT)).isDirectory()) throw new Error('Каталог файлов недоступен')
const client=new Client({connectionString:RESTORED_DATABASE_URL})
await client.connect()
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const {rows}=await client.query('SELECT id,org_id,bytes,sha256 FROM assets ORDER BY id')
  const byId=new Map(rows.map(asset=>[asset.id,asset]))
  const snapshots=new Map()
  if((await client.query("SELECT to_regclass('source_page_contents') AS relation")).rows[0].relation){
    const damaged=await client.query("SELECT hash FROM source_page_contents WHERE hash<>encode(sha256(raw),'hex') LIMIT 1")
    if(damaged.rowCount)throw new Error('Нарушена целостность оригинала страницы: '+damaged.rows[0].hash)
    const archived=await client.query('SELECT id,org_id,url FROM source_page_snapshots')
    for(const row of archived.rows)snapshots.set(row.id,row)
  }
  const records=await client.query(`
    SELECT id,org_id,content FROM materials
    UNION ALL
    SELECT m.id,m.org_id,a.snapshot FROM material_approvals a JOIN materials m ON m.id=a.material_id`)
  for(const record of records.rows){
    const post=record.content
    const citations=[...(post.sources??[]),...Object.values(post.aiReviews??{}).flatMap(review=>review.evidence??[])]
    for(const citation of citations.filter(row=>row.snapshotId)){
      const snapshot=snapshots.get(citation.snapshotId)
      if(!snapshot || snapshot.org_id!==record.org_id || snapshot.url!==citation.url)
        throw new Error('Нарушена связь материала со снимком источника: '+record.id)
    }
    const attachments=Object.values(post.channelFiles ?? {}).flat()
    const approved=post.approvedFiles ?? {}
    const ids=new Set([post.imageAssetId,...attachments.map(file=>file.id),...Object.keys(approved)].filter(Boolean))
    for(const id of ids){
      const asset=byId.get(id)
      if(!asset || asset.org_id!==record.org_id)
        throw new Error('Нарушена связь материала с файлом: '+record.id+' / '+id)
      if(approved[id]?.sha256 && approved[id].sha256!==asset.sha256)
        throw new Error('Изменилась контрольная сумма согласованного файла: '+id)
    }
  }
  for(const asset of rows) {
    if(!asset.sha256) throw new Error('Для файла отсутствует исходная контрольная сумма: '+asset.id)
    const path=join(RESTORED_FILE_ROOT,asset.id)
    if(!(await lstat(path)).isFile())throw new Error('Вместо файла обнаружен другой объект: '+asset.id)
    const hash=createHash('sha256')
    let size=0
    for await(const chunk of createReadStream(path)) {
      size+=chunk.length
      hash.update(chunk)
    }
    if(size!==asset.bytes || hash.digest('hex')!==asset.sha256)
      throw new Error('Нарушена целостность файла: '+asset.id)
  }
  await client.query('COMMIT')
  console.log('Проверено файлов:',rows.length,'Карточек и согласованных версий:',records.rowCount)
} finally { await client.end() }
