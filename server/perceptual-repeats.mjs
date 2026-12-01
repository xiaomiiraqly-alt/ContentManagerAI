import sharp from 'sharp'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {sql} from 'drizzle-orm'

export async function differenceHash(bytes){
  const rgb=await sharp(bytes,{limitInputPixels:40000000}).rotate().flatten({background:'white'}).toColourspace('srgb').resize(9,8,{fit:'fill'}).raw().toBuffer()
  const pixels=[],means=[0,0,0]
  for(let i=0;i<rgb.length;i+=3){pixels.push((rgb[i]*3+rgb[i+1]*6+rgb[i+2])/10);for(let c=0;c<3;c++)means[c]+=rgb[i+c]}
  let hash=0n
  for(let y=0;y<8;y++)for(let x=0;x<8;x++)hash=(hash<<1n)|BigInt(pixels[y*9+x]>pixels[y*9+x+1])
  return hash.toString(16).padStart(16,'0')+':'+means.map(v=>Math.round(v/pixels.length).toString(16).padStart(2,'0')).join('')
}
export function similarHash(a,b){
  const [first,ca]=a.split(':'),[second,cb]=b.split(':')
  if(!ca||!cb)return false
  let colorDistance=0
  for(let i=0;i<6;i+=2)colorDistance+=Math.abs(parseInt(ca.slice(i,i+2),16)-parseInt(cb.slice(i,i+2),16))
  if(colorDistance>100)return false
  let xor=BigInt('0x'+first)^BigInt('0x'+second),distance=0
  while(xor && distance<=6){xor&=xor-1n;distance++}
  return distance<=6
}
export function mediaIds(content){
  return [content.imageAssetId,...(content.intakeAssetIds??[]),...Object.values(content.channelFiles??{}).flatMap(rows=>rows.flatMap(row=>[row.id,row.variantOf]))].filter(Boolean)
}
export async function perceptualHashes(db,root,ids,actor){
  if(!ids.length)return new Map()
  const rows=(await db.execute(sql`SELECT a.id,a.sha256,h.dhash FROM assets a JOIN memberships m ON m.org_id=a.org_id AND m.user_id=${actor}
    LEFT JOIN asset_perceptual_hashes h ON h.asset_id=a.id AND h.source_hash=a.sha256
    WHERE a.id IN(SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::jsonb)) AND a.state='clean'
    AND a.bytes BETWEEN 1 AND 20971520 AND lower(a.name) ~ '[.](png|jpe?g|webp)$' ORDER BY a.id LIMIT 200`)).rows
  const hashes=new Map()
  for(const row of rows){
    if(row.dhash?.includes(':')){hashes.set(row.id,row.dhash);continue}
    const data=await readFile(join(root,row.id)).catch(()=>null)
    if(!data || createHash('sha256').update(data).digest('hex')!==row.sha256)continue
    let hash
    try{hash=await differenceHash(data)}catch{continue}
    await db.execute(sql`INSERT INTO asset_perceptual_hashes(asset_id,source_hash,dhash) VALUES(${row.id},${row.sha256},${hash})
      ON CONFLICT(asset_id) DO UPDATE SET source_hash=excluded.source_hash,dhash=excluded.dhash`)
    hashes.set(row.id,hash)
  }
  return hashes
}
