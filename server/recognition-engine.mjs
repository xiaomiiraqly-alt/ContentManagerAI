import {createHash} from 'node:crypto'
import {stat,realpath} from 'node:fs/promises'
import {delimiter,join} from 'node:path'

async function fingerprint(paths){
  for(const path of paths.filter(Boolean)){
    try{
      const resolved=await realpath(path),info=await stat(resolved,{bigint:true})
      if(info.isFile())return [resolved,String(info.size),String(info.ctimeNs),String(info.mtimeNs)]
    }catch(error){if(!['ENOENT','ENOTDIR','EACCES'].includes(error.code))throw error}
  }
  return ['unavailable',paths[0] || '']
}
function command(name){
  return fingerprint(name.includes('/')?[name]:(process.env.PATH || '').split(delimiter).map(dir=>join(dir,name)))
}
export async function recognitionEngineKey(kind){
  const files=kind==='transcript'
    ? [command(process.env.WHISPER_CLI_PATH || 'whisper-cli'),fingerprint([process.env.WHISPER_MODEL_PATH]),command('ffmpeg'),command('ffprobe')]
    : [command('tesseract'),...['rus','eng'].map(language=>fingerprint(
      (process.env.TESSDATA_PREFIX?[process.env.TESSDATA_PREFIX]:['/usr/share/tesseract-ocr/5/tessdata','/usr/share/tesseract-ocr/4.00/tessdata','/usr/share/tessdata'])
        .map(dir=>join(dir,language+'.traineddata'))))]
  return createHash('sha256').update(JSON.stringify([kind,kind==='transcript'?'ru/mono-16000/segments-v1':'rus+eng/plain-v1',await Promise.all(files)])).digest('hex')
}
