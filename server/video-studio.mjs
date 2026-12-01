import {z} from 'zod'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {clipCaptions,exportVideo} from './video-export.mjs'
const run=promisify(execFile),sec=z.number().finite().min(0).max(86400)
const interval=z.strictObject({start:sec,end:sec,assetId:z.uuid().optional()}).refine(v=>v.end>v.start)
const cue=z.strictObject({start:z.number().int().nonnegative().max(86400000),end:z.number().int().positive().max(86400000),text:z.string().trim().min(1).max(500)}).refine(v=>v.end>v.start)
export const videoOptions=z.strictObject({background:z.string().regex(/^#[0-9a-f]{6}$/i).optional(),textColor:z.string().regex(/^#[0-9a-f]{6}$/i).optional(),aspect:z.enum(['original','vertical','square']).optional(),segments:z.array(interval).max(12).optional(),
  cues:z.array(cue).max(500).optional(),title:z.string().trim().max(120).optional(),intro:z.string().trim().max(120).optional(),logo:z.uuid().optional(),voice:z.uuid().optional()})
  .refine(v=>(v.segments||[]).reduce((n,r)=>n+r.end-r.start,0)<=120,'Общая длительность до 120 секунд.')
const time=ms=>new Date(ms).toISOString().slice(11,23)
export function vtt(cues){
  return 'WEBVTT\n\n'+cues.map(c=>time(c.start)+' --> '+time(c.end)+'\n'+c.text.replace(/[<>\r\n]/g,' ')).join('\n\n')+'\n'
}
export async function renderStudio(path,params,options,resolveAsset){
  if(!Object.keys(options).length)return exportVideo(path,params)
  if(params.kind==='cover')return exportVideo(path,params)
  const {start,end}=params
  if(params.kind==='captions')return options.cues?.length?clipCaptions(vtt(options.cues),start,end):exportVideo(path,params)
  const dir=await mkdtemp(join(tmpdir(),'cm-cut-'))
  const invoke=(args)=>run('ffmpeg',['-nostdin','-v','error','-filter_threads','1','-filter_complex_threads','1',...args],{cwd:dir,timeout:120000,killSignal:'SIGKILL',maxBuffer:2*1024*1024})
  try{
    const intervals=options.segments?.length?options.segments:[{start,end}],list=[]
    // Normalize individual clips to the same resolution, frame rate and audio layout before concatenation.
    for(const [i,row] of intervals.entries()){
      const source=row.assetId?await resolveAsset(row.assetId,'video'):path
      const bytes=await exportVideo(source,{...row,kind:'clip'})
      const clip='input'+i+'.mp4',part='part'+i+'.mp4'
      await writeFile(join(dir,clip),bytes)
      const {stdout}=await run('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height','-of','json',clip],{cwd:dir,timeout:10000})
      const streams=JSON.parse(stdout).streams,dimensions=streams.find(s=>s.codec_type==='video')
      const w=options.aspect==='vertical'?540:options.aspect==='square'?720:dimensions.width>=dimensions.height?960:540,
        h=options.aspect==='vertical'?960:options.aspect==='square'?720:dimensions.width>=dimensions.height?540:960
      // An original-aspect montage uses the first scene's canvas.
      if(i===0)list.push({w,h})
      const canvas=list[0],args=['-threads','2','-i',clip],hasAudio=streams.some(s=>s.codec_type==='audio')
      if(!hasAudio)args.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo')
      let filter='scale='+canvas.w+':'+canvas.h+':force_original_aspect_ratio=decrease,pad='+canvas.w+':'+canvas.h+':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25'
      if(options.cues?.length && !row.assetId){
        const caption=clipCaptions(vtt(options.cues),row.start,row.end)
        if(caption.includes(' --> ')){await writeFile(join(dir,'speech.vtt'),caption);filter+=',subtitles=speech.vtt'}
      }
      if(options.title && i===0){await writeFile(join(dir,'title.txt'),options.title);filter+=",drawtext=textfile=title.txt:expansion=none:fontsize=32:fontcolor=white:box=1:boxcolor=black@0.6:x=(w-tw)/2:y=h*0.12:enable='lt(t,3)'"}
      args.push('-map','0:v:0','-map',hasAudio?'0:a:0':'1:a:0','-t',String(row.end-row.start),'-vf',filter,'-c:v','libx264','-preset','veryfast','-threads','2','-pix_fmt','yuv420p','-c:a','aac','-ac','2','-ar','48000',part)
      await invoke(args)
      list.push(part)
    }
    if(options.intro){
      const {w,h}=list[0]
      await writeFile(join(dir,'intro.txt'),options.intro)
      await invoke(['-f','lavfi','-i','color=c=0x'+(options.background||'#20352d').slice(1)+':s='+w+'x'+h+':r=25','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','2',
        '-vf','drawtext=textfile=intro.txt:expansion=none:fontsize=32:fontcolor=0x'+(options.textColor||'#ffffff').slice(1)+':x=(w-tw)/2:y=(h-th)/2','-c:v','libx264','-preset','veryfast','-threads','2','-pix_fmt','yuv420p','-c:a','aac','intro.mp4'])
      list.splice(1,0,'intro.mp4')
    }
    await writeFile(join(dir,'list.txt'),list.slice(1).map(p=>"file '"+p+"'").join('\n'))
    const args=['-f','concat','-safe','1','-i','list.txt']
    if(options.logo){const logo=await resolveAsset(options.logo,'logo');args.push('-f','image2','-pattern_type','none','-c:v','png','-i',logo)}
    if(options.voice){const voice=await resolveAsset(options.voice,'voice');args.push('-f','wav','-i',voice)}
    if(options.logo)args.push('-filter_complex','[1:v]scale=120:-1[l];[0:v][l]overlay=W-w-18:H-h-18[v]','-map','[v]','-c:v','libx264','-threads','2','-preset','veryfast')
    else args.push('-map','0:v','-c:v','copy')
    if(options.voice)args.push('-map',(options.logo?'2':'1')+':a:0','-af','apad','-shortest','-c:a','aac')
    else args.push('-map','0:a','-c:a','copy')
    await invoke([...args,'-map_metadata','-1','-fs','33554433','-movflags','+faststart','result.mp4'])
    const bytes=await readFile(join(dir,'result.mp4'))
    if(bytes.length>=33554432)throw Error('Сократите длительность ролика.')
    return bytes
  }finally{await rm(dir,{recursive:true,force:true})}
}
export async function sceneSuggestions(path,start){
  const {stderr}=await run('ffmpeg',['-nostdin','-hide_banner','-threads','2','-filter_threads','1','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-ss',String(start),'-t','120','-i',path,'-an','-vf',"scale=320:-2,select='gt(scene,0.28)',showinfo",'-f','null','-'],{timeout:45000,maxBuffer:2*1024*1024})
  const stops=[...stderr.matchAll(/pts_time:([0-9.]+)/g)].slice(0,13).map(m=>start+Number(m[1]))
  return stops.slice(0,12).map((value,i)=>({start:value,end:Math.min(value+5,stops[i+1]??value+5),reason:'Смена сцены'}))
}
