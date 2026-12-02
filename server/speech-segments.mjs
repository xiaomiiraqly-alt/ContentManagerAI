import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm,open} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const run=promisify(execFile)
const problem=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
export async function speechSegments(path,modelPath=process.env.WHISPER_MODEL_PATH,language='ru'){
  if(!modelPath)throw problem(503,'Локальная модель Whisper.cpp не настроена.')
  const handle=await open(path,'r'),magic=Buffer.alloc(16)
  try{await handle.read(magic,0,16,0)}finally{await handle.close()}
  const ascii=magic.toString('latin1')
  const format=ascii.slice(4,8)==='ftyp'?'mov':ascii.startsWith('OggS')?'ogg':ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WAVE'?'wav':
    ascii.startsWith('ID3') || magic[0]===255 && (magic[1]&224)===224?'mp3':''
  if(!format)throw problem(422,'Выберите WAV, MP3, OGG/Opus или MP4/MOV с речью.')
  const dir=await mkdtemp(join(tmpdir(),'cm-speech-'))
  try{
    const options=['-protocol_whitelist','file','-f',format,...(format==='mov'?['-enable_drefs','0']:[])]
    const {stdout}=await run('ffprobe',['-v','error',...options,'-show_entries','format=duration','-of','default=nw=1:nk=1',path],{timeout:15000})
    const duration=Number(stdout.trim())
    if(!(duration>0 && duration<=1800))throw problem(422,'Для распознавания выберите запись длительностью до 30 минут.')
    const wav=join(dir,'speech.wav'),out=join(dir,'transcript')
    await run('ffmpeg',['-nostdin','-v','error','-threads','2',...options,'-i',path,'-map','0:a:0','-vn','-t','1800','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{timeout:90000,killSignal:'SIGKILL'})
    await run(process.env.WHISPER_CLI_PATH || 'whisper-cli',['-m',modelPath,'-f',wav,'-l',language,'-t','2','-oj','-of',out,'-np'],{timeout:300000,killSignal:'SIGKILL',maxBuffer:2*1024*1024})
    const json=JSON.parse(await readFile(out+'.json','utf8')),segments=[]
    for(const cue of json.transcription || []){
      const start=Number(cue.offsets?.from),end=Number(cue.offsets?.to),text=cue.text?.trim()
      if(Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>start&&text)segments.push({start,end,text})
    }
    if(!segments.length)throw problem(422,'Речь не распознана.')
    return {text:segments.map(s=>s.text).join(' '),segments}
  }catch(e){if(e.statusCode)throw e;throw problem(503,'Не удалось извлечь аудио или распознать речь. Проверьте аудиодорожку, FFmpeg и локальную модель.')}
  finally{await rm(dir,{recursive:true,force:true})}
}
