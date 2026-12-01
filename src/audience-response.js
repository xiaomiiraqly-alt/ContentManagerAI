export function recommendedSlot(cells,age){
  if(age==='latest')return null
  const comparable=cells.filter(c=>c.materials>=5 && c.placements===c.measured)
    .sort((a,b)=>b.average-a.average)
  if(comparable.length<2 || comparable[0].average<=comparable[1].average)return null
  return comparable[0]
}
