export function comparableSlots(cells,age){
  if(age==='latest')return []
  return cells.filter(c=>c.materials>=5 && c.placements===c.measured)
    .sort((a,b)=>b.average-a.average || a.day-b.day || a.hour-b.hour)
}

export function recommendedSlot(cells,age){
  const comparable=comparableSlots(cells,age)
  if(comparable.length<2 || comparable[0].average<=comparable[1].average)return null
  return comparable[0]
}
