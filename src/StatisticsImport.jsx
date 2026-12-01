import {useState} from 'react'
import {api} from './Access'
import {statisticsHeader} from './placement-counters'

const template='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+statisticsHeader.join(';')+'\r\n')

export function StatisticsImport({path,row,reload}){
  const [file,setFile]=useState(null),[busy,setBusy]=useState(false)
  const [note,setNote]=useState(''),[error,setError]=useState('')
  async function submit(){
    setBusy(true);setError('');setNote('')
    try{
      if(file.size>524288)throw new Error('Файл превышает 512 КиБ')
      const csv=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      const result=await api(path+'/import','POST',{revision:row.revision,channel:row.channel_id,csv})
      setNote('Добавлено '+result.inserted+' · Уже в истории '+result.duplicates)
      await reload()
    }catch(e){setError(e instanceof TypeError?'Не удалось прочитать файл. Используйте UTF-8.':e.message)}
    finally{setBusy(false)}
  }
  return <details>
    <summary>Импорт статистики из CSV</summary>
    <a className="underline" href={template} download={'statistics-'+row.channel_id+'-v'+row.revision+'.csv'}>Скачать шаблон CSV</a>
    <p>Одна строка на наблюдение. Введите время по Москве в формате ГГГГ-ММ-ДД ЧЧ:ММ и источник. Пустой счётчик означает отсутствие данных.</p>
    <label>Файл наблюдений (UTF-8)<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{
      setFile(e.target.files[0] ?? null);setNote('');setError('')
    }}/></label>
    <button type="button" className="secondary" disabled={!file || busy} onClick={submit}>Импортировать наблюдения</button>
    {note && <p role="status">{note}</p>}
    {error && <p role="alert">{error}</p>}
  </details>
}
