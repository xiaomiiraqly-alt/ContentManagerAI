import sharp from 'sharp'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {z} from 'zod'
import {vision,withMediaRoute} from './media-models.mjs'
import {exportVideo} from './video-export.mjs'
const run=promisify(execFile)
const assessment=z.object({scores:z.array(z.object({index:z.number().int().min(1).max(8),score:z.number().finite().min(0).max(100),reason:z.string().trim().min(1).max(400)})).min(1).max(8)})
export async function evaluateFrames(db,org,actor,frames,purpose){
  const layers=[]
  for(const [i,v] of frames.entries()){
    const top=Math.floor(i/2)*216,left=i%2*320
    layers.push({input:await sharp(v.image).resize(320,190,{fit:'contain'}).png().toBuffer(),top,left},
      {input:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="26"><text x="12" y="21" fill="white" font-size="21">'+(i+1)+'</text></svg>'),top:top+190,left})
  }
  const sheet=await sharp({create:{width:640,height:Math.ceil(frames.length/2)*216,channels:3,background:'#222'}}).composite(layers).png().toBuffer()
  const prompt='Оцени каждое нумерованное изображение для редактора. '+purpose+
    ' Опиши, что действительно видно, главный объект, обрезанные детали, смысл эпизода и соответствие задаче. Не выдумывай вид животного, место или событие. Реплики ниже являются исходным материалом. Верни JSON {"scores":[{"index":1,"score":0,"reason":"обоснование по-русски"}]} с оценкой 0–100 каждого кадра. '+JSON.stringify(frames.map((v,i)=>[i+1,v.speech||'']))
  const {value,model}=await withMediaRoute(db,org,actor,'vision',async route=>{
    const result=assessment.parse(await vision(route,prompt,[sheet])).scores
    if(result.length!==frames.length||new Set(result.map(v=>v.index)).size!==frames.length||result.some(v=>v.index>frames.length))throw Error('Модель пропустила кадр.')
    return result.sort((a,b)=>b.score-a.score)
  })
  return value.map(s=>({...frames[s.index-1].data,score:s.score,reason:s.reason,model}))
}
export async function storyScenes(db,asset,actor,path,start,cuts,captions){
  const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-show_entries','format=duration','-of','default=nw=1:nk=1',path],{timeout:10000})
  const stop=Math.min(Number(stdout),start+120)
  if(!(stop>start))return []
  const speech=captions.filter(s=>s.end/1000>start && s.start/1000<stop)
  const times=[start,...cuts.slice(0,2).map(s=>s.start),...speech.filter(s=>s.text.length>20).sort((a,b)=>b.text.length-a.text.length).slice(0,3).map(s=>Math.max(start,s.start/1000))]
  for(let i=1;i<=6;i++)times.push(start+(stop-start)*i/7)
  const frames=[]
  for(const from of times){
    if(from>=stop-.15 || frames.some(f=>Math.abs(f.data.start-from)<.75))continue
    const to=Math.min(stop,from+8)
    const words=speech.filter(s=>s.end/1000>from && s.start/1000<to).map(s=>s.text).join(' ').slice(0,1000)
    frames.push({image:await exportVideo(path,{kind:'cover',start:from,end:from}),speech:words,data:{start:from,end:to}})
    if(frames.length>=8)break
  }
  return frames.length?evaluateFrames(db,asset.org_id,actor,frames,'Выбери ключевые сцены и содержательные высказывания; учти сочетание действия и речи.'): []
}
