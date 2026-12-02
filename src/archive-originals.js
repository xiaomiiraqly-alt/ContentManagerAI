export async function attachArchiveOriginals(items,files,org,upload,progress){
  // The directory chooser prefixes every name with the selected directory.
  const available=new Map([...files].map(f=>[f.webkitRelativePath.split('/').slice(1).join('/'),f]))
  const uploads=new Map()
  for(const entry of items){
    const paths=entry.attachments?.map(a=>a.path).filter(Boolean)??[]
    for(const path of paths){
      const file=available.get(path)
      if(!file)continue
      if(!uploads.has(path)){
        progress('Загрузка оригинала '+file.name)
        uploads.set(path,(await upload(file,org,progress)).id)
      }
      entry.assetIds=[...new Set([...(entry.assetIds??[]),uploads.get(path)])]
    }
  }
  return uploads.size
}
