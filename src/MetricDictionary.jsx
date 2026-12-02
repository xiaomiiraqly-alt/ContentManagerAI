import {metricDictionary} from './metric-dictionary.js'
export function MetricDictionary(){

  return <details><summary>Справочник показателей</summary><p>Рабочий обработчик проверяет новые доступные счётчики постов каждые пять минут. После успешного наблюдения повторный запрос возможен через час, после неуспешного — через 15 минут. Замер аудитории сохраняется раз в день по Москве. Ручные наблюдения содержат время и источник.</p>
    <table><thead><tr>{['Показатель','Единица','Расчёт','Источник и обновление'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{metricDictionary.map(row=><tr key={row[0]}>{row.map(s=><td key={s}>{s}</td>)}</tr>)}</tbody></table></details>
}
