import {open} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'
import {z} from 'zod'
import {fileDigest} from './file-digest.mjs'
import {extractKnowledgePages} from './knowledge-extract.mjs'
import {extractPdfPages} from './pdf-pages.mjs'
export function registerMediaPreview(app,db,user,fail,root){
  app.get('/api/assets/:id/preview',async(req,res)=>{
    const actor=await user(req),id=z.uuid().parse(req.params.id)
    const row=(await db.execute(sql`SELECT a.* FROM assets a JOIN memberships m ON m.org_id=a.org_id WHERE m.user_id=${actor.id} AND a.id=${id}`)).rows[0]
    if(!row || row.state!=='clean')fail(404,'Проверенный оригинал недоступен.')
    const path=join(root,id)
    if(await fileDigest(path)!==row.sha256)fail(409,'Контрольная сумма изменилась.')
    const file=await open(path,'r')
    let stream=false
    try{
      const head=Buffer.alloc(16);await file.read(head,0,16,0)
      const ascii=head.toString('latin1')
      const mime=ascii.slice(4,8)==='ftyp' && /\.(mp4|mov|m4v)$/i.test(row.name)?'video/mp4':
        ascii.startsWith('OggS')?'audio/ogg':ascii.startsWith('RIFF') && ascii.slice(8,12)==='WAVE'?'audio/wav':
        ascii.startsWith('ID3')||head[0]===255&&(head[1]&224)===224?'audio/mpeg':''
      res.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
      if(mime){
        const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/),total=Number(row.bytes)
        let start=0,end=total-1
        if(req.headers.range){
          if(!range)return res.code(416).header('Content-Range','bytes */'+total).send()
          start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),end):end
          if(!Number.isSafeInteger(start)||start>end)return res.code(416).header('Content-Range','bytes */'+total).send()
          res.code(206).header('Content-Range','bytes '+start+'-'+end+'/'+total)
        }
        stream=true
        return res.header('Accept-Ranges','bytes').header('Content-Length',end-start+1).type(mime).send(file.createReadStream({start,end}))
      }
      if(row.bytes>10*1024*1024 || !/\.(pdf|docx|xlsx|txt|html?)$/i.test(row.name))fail(422,'Предпросмотр документа доступен для файлов до 10 МБ.')
      const data=await file.readFile(),pages=/\.pdf$/i.test(row.name)?await extractPdfPages(data):await extractKnowledgePages(data,row.name)
      return {text:pages.slice(0,20).join('\n\n').slice(0,40000)||'На страницах нет текстового слоя.'}
    }finally{if(!stream)await file.close()}
  })
}
