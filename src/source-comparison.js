const tokens=value=>new Set(value.toLowerCase().replaceAll('ё','е').match(/[а-яa-z]{4,}/gu)??[])
function statements(row,index){
  const text=(row.excerpt??row.text??'').slice(0,16000)
  return text.split(/(?<=[.!?])(?=\s)|[\r\n]+/u).map(line=>line.trim()).filter(Boolean).slice(0,40).map(line=>{
    const numbers=[...line.matchAll(/(\d+(?:[.,]\d+)?)\s*(га(?![а-я])|км(?![а-я])|%|руб|гектар[а-я]*|особ[а-я]*|человек[а-я]*|тонн[а-я]*|километр[а-я]*|год[а-я]*)/giu)]
      .map(m=>({value:m[1].replace(',','.'),unit:m[2].toLowerCase().slice(0,3)}))
    return {index,line:line.trim(),words:tokens(line),numbers,negative:/(?:^|\s)(?:не|запрещено|отсутствует)(?:\s|$)/iu.test(line)}
  })
}
export function compareSources(rows){
  const claims=rows.map(statements),matches=[]
  for(let i=0;i<claims.length;i++)for(let j=i+1;j<claims.length;j++){
    if(rows[i].url && rows[i].url===rows[j].url)continue
    for(const a of claims[i])for(const b of claims[j]){
      const common=[...a.words].filter(w=>b.words.has(w)).length
      if(common<2 || common/Math.max(a.words.size,b.words.size)<0.35)continue
      const numeric=a.numbers.some(x=>b.numbers.some(y=>x.unit===y.unit)&&!b.numbers.some(y=>y.unit===x.unit&&y.value===x.value))
      if(numeric || a.negative!==b.negative){
        matches.push({first:i,second:j,left:a.line,right:b.line,reason:numeric?'Разные числовые показатели с одинаковой единицей':'Различается отрицание утверждения'})
        if(matches.length>=12)return matches
      }
    }
  }
  return matches
}
export function comparisonKey(rows){
  const text=JSON.stringify(rows.map(r=>[r.id,r.date,r.url,r.excerpt]))
  let hash=2166136261
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619)
  return (hash>>>0).toString(16)
}
