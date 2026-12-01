export const channelCanvases={telegram:[1280,720],vk:[1080,1350],max:[1080,1080]}
export const layouts={'Инфографика':'{{значение}}\n{{показатель}}','Красная книга':'{{вид}}\n{{категория}}','Анонс':'{{дата}}\n{{место}}','Коллаж':'{{заголовок}}','Открытка':'{{поздравление}}'}
export function visualFrame(template='Анонс',brand={}){
  const image={type:'image',assetId:null,x:0,y:0,w:1,h:.7,opacity:1}
  return {template,background:brand.palette||'#18382d',fields:{},layers:template==='Коллаж'?[{...image,w:.49},{...image,x:.51,w:.49},{...textLayer(layouts[template]),color:brand.paletteText||'#ffffff'}]:
    [image,{...textLayer(layouts[template]),color:brand.paletteText||'#ffffff'}]}
}
export function textLayer(text='Надпись'){return {type:'text',text,x:.05,y:.72,w:.90,h:.26,color:'#ffffff',font:'sans-serif',size:.052,opacity:1}}
export function filled(text,fields){return text.replace(/\{\{([^{}]{1,60})\}\}/g,(all,k)=>fields[k] || all)}
