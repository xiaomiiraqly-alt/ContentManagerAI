import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const run=promisify(execFile)
const inputOptions=['-protocol_whitelist','file','-f','mov','-enable_drefs','0']
function failure(statusCode,message) {
  return Object.assign(new Error(message),{statusCode})
}

const stamp=/^(\d+):(\d{2}):(\d{2})\.(\d{3})$|^(\d{2}):(\d{2})\.(\d{3})$/
function milliseconds(value) {
  const match=stamp.exec(value)
  if(!match) throw new Error('Invalid WebVTT timestamp')
  const [,h,m,s,ms,shortM,shortS,shortMs]=match
  return ((Number(h || 0)*60+Number(m || shortM))*60+Number(s || shortS))*1000+Number(ms || shortMs)
}
function timestamp(ms) {
  const iso=new Date(ms).toISOString()
  return iso.slice(11,23)
}

// FFmpeg produces canonical cues. Keep a cue already active at the cut point.
export function clipCaptions(vtt,start,end) {
  const from=Math.round(start*1000),to=Math.round(end*1000)
  const cues=[]
  for(const block of vtt.trim().replace(/\r/g,'').split(/\n\s*\n/)) {
    const lines=block.split('\n')
    const index=lines.findIndex(line=>line.includes(' --> '))
    if(index<0) continue
    const [a,b,...settings]=lines[index].trim().split(/\s+-->\s+|\s+/)
    const begin=Math.max(from,milliseconds(a)),finish=Math.min(to,milliseconds(b))
    if(finish<=begin) continue
    lines[index]=[timestamp(begin-from)+' --> '+timestamp(finish-from),...settings].join(' ')
    cues.push(lines.join('\n'))
  }
  return Buffer.from('WEBVTT\n\n'+cues.join('\n\n')+'\n')
}

export async function exportVideo(path,{start,end,kind}) {
  let metadata
  try {
    const {stdout}=await run('ffprobe',['-v','error',...inputOptions,'-show_entries','format=duration:stream=index,codec_type,codec_name,width,height','-of','json',path],
      {windowsHide:true,timeout:15000,maxBuffer:256*1024})
    metadata=JSON.parse(stdout)
  } catch(error) {
    if(error.code==='ENOENT') throw failure(503,'На сервере недоступен FFprobe.')
    throw failure(422,'Не удалось прочитать видео MP4/MOV.')
  }
  const video=metadata.streams.find(stream=>stream.codec_type==='video')
  if(!video || video.width*video.height>3840*2160) throw failure(422,'Выберите видео с разрешением до 4K.')
  const duration=Number(metadata.format.duration)
  if(!Number.isFinite(duration) || start>=duration || (kind!=='cover' && end>duration+0.001)) {
    throw failure(422,'Интервал выходит за длительность видео ('+ (Number.isFinite(duration)?duration.toFixed(2):'?')+' с).')
  }
  const args=['-nostdin','-v','error','-threads','2',...inputOptions]
  if(kind!=='captions') args.push('-ss',String(start))
  args.push('-i',path)
  if(kind==='clip') args.push('-t',String(end-start))
  if(kind==='cover') args.push('-map','0:'+video.index,'-frames:v','1','-vf','scale=min(1280\\,iw):-2','-c:v','mjpeg','-f','image2pipe')
  if(kind==='clip') args.push('-map','0:'+video.index,'-map','0:a:0?','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-map_metadata','-1','-movflags','frag_keyframe+empty_moov','-f','mp4')
  if(kind==='captions') {
    const track=metadata.streams.find(stream=>stream.codec_type==='subtitle' && ['mov_text','webvtt','subrip','ass','ssa'].includes(stream.codec_name))
    if(!track) throw failure(422,'В оригинале отсутствует текстовая дорожка субтитров.')
    args.push('-map','0:'+track.index,'-c:s','webvtt','-f','webvtt')
  }
  try {
    const {stdout}=await run('ffmpeg',[...args,'pipe:1'],{windowsHide:true,timeout:120000,maxBuffer:32*1024*1024,encoding:'buffer'})
    if(!stdout.length) throw new Error('Empty export')
    return kind==='captions' ? clipCaptions(stdout.toString('utf8'),start,end) : stdout
  } catch(error) {
    if(error.code==='ENOENT') throw failure(503,'На сервере недоступен FFmpeg.')
    throw failure(422,'Не удалось подготовить файл. Проверьте кодек или сократите интервал.')
  }
}
