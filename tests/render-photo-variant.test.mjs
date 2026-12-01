import test from 'node:test'
import assert from 'node:assert/strict'
const sharp=await import('sharp').then(module=>module.default).catch(()=>null)
const pixels={skip:sharp?false:'Sharp отсутствует в этом окружении'}
import {renderPhotoVariant} from '../server/render-photo-variant.mjs'

const params={width:3,height:3,format:'png',fit:'cover',position:'centre',quality:90}
async function strip(){
  const pixels=Buffer.alloc(6*3*3)
  for(let y=0;y<3;y++)for(let x=0;x<6;x++)pixels[(y*6+x)*3+(x<3?0:2)]=255
  return sharp(pixels,{raw:{width:6,height:3,channels:3}}).png().toBuffer()
}
async function pixel(bytes,left,top){
  return [...await sharp(bytes).extract({left,top,width:1,height:1}).removeAlpha().raw().toBuffer()]
}

test('кадрирование привязано к стороне, вписывание создаёт белые поля',pixels,async()=>{
  const input=await strip()
  const west=await renderPhotoVariant(input,{...params,position:'west'})
  const east=await renderPhotoVariant(input,{...params,position:'east'})
  assert.deepEqual(await pixel(west.bytes,1,1),[255,0,0])
  assert.deepEqual(await pixel(east.bytes,1,1),[0,0,255])
  const contain=await renderPhotoVariant(input,{...params,width:6,height:7,fit:'contain'})
  assert.deepEqual(await pixel(contain.bytes,1,0),[255,255,255])
  assert.deepEqual(await pixel(contain.bytes,1,2),[255,0,0])
  assert.deepEqual(await pixel(contain.bytes,5,4),[0,0,255])
})

test('копия учитывает EXIF-поворот и не сохраняет автора и ориентацию',pixels,async()=>{
  const input=await sharp(await strip()).withMetadata({orientation:6,exif:{IFD0:{Artist:'Fixture Author'}}}).tiff({compression:'none'}).toBuffer()
  assert.equal((await sharp(input).metadata()).orientation,6)
  const output=await renderPhotoVariant(input,{...params,width:3,height:6,fit:'contain'})
  assert.deepEqual(await pixel(output.bytes,1,0),[255,0,0])
  assert.deepEqual(await pixel(output.bytes,1,5),[0,0,255])
  const meta=await sharp(output.bytes).metadata()
  for(const key of ['exif','orientation','icc','iptc','xmp'])assert.equal(meta[key],undefined)
})

test('кодеки выдают заявленный формат и размеры, повторно читают JPEG и WebP',pixels,async()=>{
  let input=await strip()
  for(const [format,mime,extension] of [['jpeg','image/jpeg','jpg'],['webp','image/webp','webp'],['png','image/png','png']]){
    const output=await renderPhotoVariant(input,{...params,format})
    const meta=await sharp(output.bytes).metadata()
    assert.deepEqual([output.mime,output.extension,output.width,output.height,meta.format],[mime,extension,3,3,format])
    input=output.bytes
  }
})

test('неподходящие сигнатуры, повреждения, размер исходника и выходные границы отвергаются',async()=>{
  for(const bytes of [Buffer.from('<svg/>'),Buffer.alloc(20*1024*1024+1)])
    await assert.rejects(renderPhotoVariant(bytes,params),{statusCode:422})
  const input=Buffer.from([255,216,255])
  for(const options of [{width:4097},{width:4096,height:4096},{width:0},{quality:0},{quality:101},{format:'svg'},{position:'entropy'}])
    await assert.rejects(renderPhotoVariant(input,{...params,...options}),{statusCode:422})
})

test('без Sharp операция возвращает явную ошибку доступности', {skip:sharp?'Sharp установлен':false},async()=>{
  await assert.rejects(renderPhotoVariant(Buffer.from([255,216,255]),params),{statusCode:503})
})

test('неполный WebP с правильной сигнатурой отклоняется декодером',pixels,async()=>{
  await assert.rejects(renderPhotoVariant(Buffer.from('RIFF....WEBP'),params),{statusCode:422})
})