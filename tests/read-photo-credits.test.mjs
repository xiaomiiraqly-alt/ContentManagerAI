import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {readPhotoCredits} from '../server/read-photo-credits.mjs'

const file=resolve('авторский снимок & (архив).jpg')
const command=resolve('ExifTool','exiftool')
const reply=row=>async()=>({stdout:JSON.stringify([row])})

test('ExifTool вызывается без shell и конфигурации, запрашиваются только поля атрибуции',async()=>{
  let called=false
  const run=async(cmd,args,options)=>{
    called=true
    assert.equal(cmd,command)
    assert.deepEqual(args.slice(0,4),['-config','','-j','-G1'])
    assert.equal(args.at(-1),file)
    assert.ok(args.includes('-IPTC:By-line'))
    assert.ok(args.includes('-XMP-xmpRights:UsageTerms'))
    assert.ok(!args.some(arg=>/gps|serial|sourcefile|filename|directory|^-all$/i.test(arg)))
    assert.equal(options.shell,false)
    assert.ok(options.timeout<=15000 && options.maxBuffer<=262144)
    return reply({'XMP-dc:Creator':['Елена','Иван'],'IFD0:Artist':'Дубликат из камеры','IPTC:Credit':'Архив парка',
      'XMP-xmpRights:UsageTerms':'По согласованию','IFD0:Copyright':'© Парк','ExifIFD:DateTimeOriginal':'2024:02:29 23:59:30-03:00',
      SourceFile:file,'GPS:GPSLatitude':100})()
  }
  assert.deepEqual(await readPhotoCredits(file,{command,run}),{author:'Елена; Иван',source:'Архив парка',terms:'По согласованию; © Парк',sourceDate:'2024-02-29'})
  assert.equal(called,true)
})

test('отсутствующие сведения не выдумываются; недействительная дата допускает запасное поле',async()=>{
  assert.deepEqual(await readPhotoCredits(file,{command,run:reply({'ExifIFD:DateTimeOriginal':'2023:02:29','XMP-dc:Creator':{bad:1}})}),
    {author:'',source:'',terms:'',sourceDate:''})
  const result=await readPhotoCredits(file,{command,run:reply({'ExifIFD:DateTimeOriginal':'2026:04:31','IPTC:DateCreated':'2025:11:30'})})
  assert.equal(result.sourceDate,'2025-11-30')
})

test('недоступная программа и неподходящий файл дают разные ошибки без вывода секретов',async()=>{
  for(const [code,statusCode] of [['ENOENT',503],[1,422],[2,422]]){
    const run=async()=>{throw Object.assign(Error('private path'),{code})}
    await assert.rejects(readPhotoCredits(file,{command,run}),e=>e.statusCode===statusCode&&!e.message.includes('private path'))
  }
  await assert.rejects(readPhotoCredits(file,{command,run:async()=>({stdout:'broken'})}),{statusCode:422})
  await assert.rejects(readPhotoCredits('relative.jpg',{command,run:assert.fail}),{statusCode:422})
  await assert.rejects(readPhotoCredits(file,{command:'other-program',run:assert.fail}),{statusCode:503})
})
