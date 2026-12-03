const text={type:'string'},integer={type:'integer'},flag={type:'boolean'},identifier={type:'string',format:'uuid'}
const list=items=>({type:'array',items}),record=properties=>({type:'object',properties})
const date={type:'string',format:'date'},nullable=s=>({anyOf:[s,{type:'null'}]})
const material=record({id:identifier,organization:text,title:text,body:text,date:text,time:text,status:{enum:['draft','review','ready','published']},
  revision:integer,platforms:list(text),sources:list(record({id:identifier,url:text,excerpt:text,date})),versions:{type:'object',additionalProperties:text},
  channelFiles:{type:'object',additionalProperties:list(record({id:identifier,name:text}))}})
const observation=record({accepted:flag,linked:flag,duplicate:flag,awaitingAlbum:flag})
const telegramPost=record({chat:record({id:integer}),message_id:integer,date:integer,text,caption:text,photo:list(record({file_id:text})),video:record({file_id:text}),document:record({file_id:text})})
const photo=record({width:{type:'integer',minimum:1,maximum:4096},height:{type:'integer',minimum:1,maximum:4096},fit:{enum:['cover','contain']},
  position:{enum:['centre','north','south','east','west']},format:{enum:['jpeg','png','webp']},quality:{type:'integer',minimum:1,maximum:100}})
const placement=record({revision:{type:'integer',minimum:1},channel:text,edition:{type:'integer',minimum:0}})
const postFields=['id','organization','title','body','status','platforms','revision']
const props=(schema,required)=>({...schema,required})
const botAccount=props(record({alias:text,revision:integer,configured:flag,webhookUrl:text}),['alias','revision','configured','webhookUrl'])
const publicationChannel=record({id:text,org_id:text,platform:text,network:text,target:nullable(text),name:nullable(text),organization:text,revision:integer,configured:flag,matched:flag})
const shapes=new Map([
 ['GET /api/connections/publication-channels',list(publicationChannel)],
 ['PUT /api/connections/publication-channels/{id}',publicationChannel],['DELETE /api/connections/publication-channels/{id}',publicationChannel],
 ['GET /api/connections/telegram',props(record({target:text,accounts:list(botAccount)}),['target','accounts'])],
 ['PUT /api/connections/telegram/{alias}',botAccount],['DELETE /api/connections/telegram/{alias}',botAccount],['POST /api/connections/telegram/{alias}/webhook',botAccount],
 ['GET /api/posts',list(props(material,postFields))],['GET /api/posts/{id}',props(material,postFields)],
 ['PUT /api/posts/{id}/calendar-date',props(material,postFields)],['GET /api/posts/{id}/approvals/{revision}',material],
 ['GET /api/calendar-context',{type:'object',additionalProperties:record({format:nullable(text),platforms:list(text),people:list(text),events:list(text),related:list(text),files:list(text),empty:list(text)})}],
 ['PUT /api/organizations/{id}/knowledge-references/{entry}',record({id:identifier,revision:integer})],
 ['GET /api/organizations/{id}/idea-plan',list(record({id:identifier,revision:integer,title:text,tag:nullable(text),date,previousDay:nullable(date),eventDate:nullable(date),platforms:list(text),score:integer,reasons:list(text)}))],
 ['POST /api/organizations/{id}/fact-research',list(record({id:identifier,claim:text,evidence:list(record({id:identifier,url:text,date,excerpt:text})),checks:list(record({})),dependencies:list(record({id:identifier,revision:integer,title:text}))}))],
 ['POST /api/observations/telegram/{org}',observation],['POST /api/observations/telegram/{org}/{key}',observation],
])
const bodies=new Map([
 ['PUT /api/connections/publication-channels/{id}',props(record({revision:integer,target:text,token:{type:'string',format:'password',writeOnly:true}}),['revision','target','token'])],
 ['DELETE /api/connections/publication-channels/{id}',props(record({revision:integer}),['revision'])],
 ['PUT /api/connections/telegram/{alias}',props(record({revision:integer,token:{type:'string',format:'password',writeOnly:true}}),['revision','token'])],
 ['DELETE /api/connections/telegram/{alias}',props(record({revision:integer}),['revision'])],
 ['POST /api/connections/telegram/{alias}/webhook',props(record({revision:integer,url:{type:'string',format:'uri'}}),['revision','url'])],
 ['POST /api/assets/{id}/photo-variants/jobs',props(photo,Object.keys(photo.properties))],
 ['POST /api/posts/{id}/placement-edits/confirm',props(placement,['revision','channel','edition'])],
 ['POST /api/posts/{id}/placement-edits',props(record({...placement.properties,body:{type:'string',minLength:1,maxLength:50000},disclosureReason:{type:'string',minLength:4,maxLength:1000}}),['revision','channel','edition','body'])],
 ['POST /api/intake-bots/{org}/{provider}',record({update_id:integer,message:telegramPost,channel_post:telegramPost})],
 ['POST /api/intake-bots/telegram',record({update_id:integer,message:telegramPost,channel_post:telegramPost})]
])
const update=record({update_id:integer,channel_post:telegramPost,edited_channel_post:telegramPost,message_reaction_count:record({chat:record({id:integer}),message_id:integer,date:integer,reactions:list(record({total_count:integer}))})})
for(const path of ['/api/observations/telegram/{org}','/api/observations/telegram/{org}/{key}'])bodies.set('POST '+path,update)
export function operationFormats(method,path){
  const key=method+' '+path
  const mimes=/\/photo-preview$|\/photo-variants\/\{variant\}\/download$/.test(path)?['image/jpeg','image/webp','image/png']:
    /\/video-jobs\/\{job\}\/download$|\/video-export$/.test(path)?['video/mp4','image/jpeg','text/vtt']:null
  return {body:bodies.get(key),response:shapes.get(key),mimes}
}
