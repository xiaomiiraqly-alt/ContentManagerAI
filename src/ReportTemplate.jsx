import {useEffect,useState} from 'react'
import {api} from './Access'
const titles={press:'Пресс-служба',management:'Руководство',ministry:'Министерство'}
const sections={plan:'План и редакционная работа',findings:'Выводы',audience:'Аудитория',engagement:'Вовлечённость',events:'Мероприятия',leaders:'Лидеры'}
export function ReportTemplate({organization,filters}){
  const [audience,choose]=useState('press'),[row,setRow]=useState(null),[refresh,again]=useState(0),[message,notify]=useState(''),[version,setVersion]=useState('')
  const path='/organizations/'+encodeURIComponent(organization)+'/report-templates/'+audience
  useEffect(()=>{let active=true;setRow(null);setVersion('');notify('')
    api(path).then(r=>{if(active)setRow(r)}).catch(e=>{if(active)notify(e.message)});return ()=>{active=false}},[path,refresh])
  async function save(){try{await api(path,'PUT',row);again(v=>v+1)}catch(e){notify(e.message)}}
  return <details><summary>Шаблон отчёта учреждения</summary><label>Адресат<select value={audience} onChange={e=>choose(e.target.value)}>{Object.entries(titles).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
    {row && <><label>Название отчёта<input value={row.title} readOnly={!row.editable} maxLength={160} onChange={e=>setRow({...row,title:e.target.value})}/></label>
      {Object.entries(sections).map(([s,name])=><label key={s}><input type="checkbox" disabled={!row.editable} checked={row.sections.includes(s)} onChange={e=>setRow({...row,sections:e.target.checked?[...row.sections,s]:row.sections.filter(k=>k!==s)})}/>{name}</label>)}
      {row.editable && <button className="secondary" type="button" onClick={save}>Сохранить новую версию шаблона</button>}
      <label>Версия для скачивания<select value={version} onChange={e=>setVersion(e.target.value)}><option value="">Текущая сохранённая</option>{row.versions.map(v=><option value={v.version} key={v.version}>{v.version} · {v.title}</option>)}</select></label>
      {['summary-csv','xlsx','pdf','docx'].map(format=><a className="secondary" key={format} download href={'/api/analytics/statistics?'+new URLSearchParams({...filters,template:audience,...(version?{templateVersion:version}:{}),view:format})}>Скачать по шаблону · {format==='summary-csv'?'CSV':format.toUpperCase()}</a>)}
    </>}<p role="status">{message}</p></details>
}
