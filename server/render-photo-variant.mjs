const inputLimit=20*1024*1024
const inputPixels=40_000_000
const formats={jpeg:['image/jpeg','jpg'],png:['image/png','png'],webp:['image/webp','webp']}
const png=Buffer.from([137,80,78,71,13,10,26,10])
const tiff=[Buffer.from([73,73,42,0]),Buffer.from([77,77,0,42])]
const white={r:255,g:255,b:255,alpha:1}

function failure(statusCode,message){
  return Object.assign(new Error(message),{statusCode})
}

function rasterFormat(input){
  if(input[0]===255&&input[1]===216&&input[2]===255)return 'jpeg'
  if(input.subarray(0,8).equals(png))return 'png'
  if(input.toString('latin1',0,4)==='RIFF'&&input.toString('latin1',8,12)==='WEBP')return 'webp'
  if(tiff.some(signature=>input.subarray(0,4).equals(signature)))return 'tiff'
  return ''
}

export async function renderPhotoVariant(bytes,options={}){
  const {width,height,fit,format,position='centre',quality=85}=options??{}
  if(![width,height].every(x=>Number.isSafeInteger(x)&&x>=1&&x<=4096)||width*height>12_000_000||
    !['contain','cover'].includes(fit)||!['centre','north','south','east','west'].includes(position)||
    typeof format!=='string'||!Object.hasOwn(formats,format)||!Number.isInteger(quality)||quality<1||quality>100)
    throw failure(422,'Проверьте размер, кадрирование, формат и качество копии.')
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>inputLimit)
    throw failure(422,'Размер исходной фотографии должен быть от 1 байта до 20 МБ.')
  const input=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const expected=rasterFormat(input)
  if(!expected)throw failure(422,'Поддерживаются фотографии JPEG, PNG, WebP и TIFF.')
  let sharp
  try{({default:sharp}=await import('sharp'))}
  catch{throw failure(503,'Локальная обработка изображений Sharp недоступна.')}
  try{
    const original=sharp(input,{limitInputPixels:inputPixels,failOn:'warning',pages:1})
    const meta=await original.metadata()
    if(meta.format!==expected||!meta.width||!meta.height||meta.width*meta.height>inputPixels)
      throw Error()
    const variant=original.rotate().resize({width,height,fit,position,background:white})
    if(format==='jpeg')variant.flatten({background:white}).jpeg({quality})
    else if(format==='webp')variant.webp({quality})
    else variant.png()
    const {data,info}=await variant.toBuffer({resolveWithObject:true})
    if(info.width!==width||info.height!==height)throw Error()
    const [mime,extension]=formats[format]
    return {bytes:data,width:info.width,height:info.height,mime,extension}
  }catch{throw failure(422,'Не удалось обработать фотографию. Проверьте формат, целостность и размер исходника.')}
}
