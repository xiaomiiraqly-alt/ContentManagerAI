import {useState} from 'react'
import {ArrowRight,Search} from 'lucide-react'

const groups=[
  ['Публикации', [
    ['Календарь','#calendar','Расписание публикаций по дням'],
    ['Банк идей','#calendar/bank','Черновики без даты публикации'],
    ['Входящие','#intake','Разобрать полученные материалы'],
    ['Быстрый приём','#calendar/intake','Записать тему или приложить оригинал'],
    ['Поиск публикаций','#search/publication','Найти пост по названию или содержанию'],
    ['Перенести публикацию','#calendar/move','Перенести пост на другую дату'],
    ['На согласовании','#overview/review','Материалы, ожидающие проверки'],
  ]],
  ['Рабочий день', [
    ['Обзор','#overview','Сроки, задачи и ближайшие публикации'],
    ['Уведомления','#notifications','События по вашим материалам'],
    ['Аналитика','#analytics','Активность по площадкам и времени'],
    ['Отчёты','#analytics/reports','Показатели размещений и выгрузки'],
    ['Очередь заданий','#jobs','Ход обработки файлов и доставок'],
  ]],
  ['Материалы', [
    ['Медиатека','#media','Найти оригинал или посмотреть, где он используется'],
    ['База знаний','#knowledge','Документы и сохранённые источники'],
    ['Шаблоны','#templates','Оформление текстов для каналов'],
    ['Информационные поводы','#events','События, факты и связанные материалы'],
    ['Экологический календарь','#calendar/ecology','Тематические даты для публикаций'],
    ['Мониторинг источников','#settings/monitoring','Поступления из подключённых источников'],
  ]],
  ['Планирование', [
    ['Регулярные публикации','#calendar/series','Настроить повторяющиеся темы'],
    ['Контент-матрица','#calendar/matrix','Сверить распределение публикаций по рубрикам'],
    ['Групповые изменения','#calendar/batch','Изменить несколько материалов одновременно'],
    ['Производственные сценарии','#settings/processes','Настроить этапы подготовки'],
    ['Пакетная подготовка','#settings/batches','Подготовить группу материалов'],
    ['Автономное планирование','#settings/planning','Настроить автоматическое составление плана'],
  ]],
  ['Настройки и доступ', [
    ['Настройки','#settings','Параметры панели и учётной записи'],
    ['Организации и каналы','#settings/organizations','Организации, их названия и площадки'],
    ['Первичная настройка каналов','#settings/channels','Настроить канал для публикаций'],
    ['Учётная запись','#settings/account','Смена пароля и выход из панели'],
    ['Рубрики','#settings/rubrics','Каталог тем организации','admin'],
    ['Сотрудники и роли','#settings/staff','Приглашения, учётные записи и права','admin'],
    ['API и подключения','#settings/connections','Ключи внешних сервисов и Telegram','workspace'],
    ['ИИ по каналам','#settings/ai','Выбор моделей для операций','owner'],
    ['Общий каталог моделей ИИ','#settings/ai-models','Доступные модели и ограничения','workspace'],
    ['Управление доставкой','#settings/delivery','Проверить или приостановить отправку','workspace'],
  ]],
]

export function WorkspaceDirectory({workspace,organization}){
  const scope=JSON.stringify([workspace.user.id,organization])
  const [filter,setFilter]=useState(()=>{
    const saved=history.state?.directorySearch
    return saved?.view===performance.timeOrigin && saved.scope===scope?saved:{scope,query:''}
  })
  const query=filter.scope===scope?filter.query:''
  function setQuery(value){
    const next={view:performance.timeOrigin,scope,query:value}
    setFilter(next)
    history.replaceState({...history.state,directorySearch:next},'')
  }
  const visible=workspace.organizations.filter(org=>organization==='all'||organization===org.id)
  const permissions={admin:visible.some(org=>org.role==='admin'),owner:visible.some(org=>org.isOwner),workspace:workspace.isWorkspaceOwner}
  const words=query.trim().toLocaleLowerCase('ru').split(/\s+/)
  const matches=groups.map(([group,links])=>[group,links.filter(([label,,description,permission])=>{
    if(permission&&!permissions[permission])return false
    const text=[group,label,description].join(' ').toLocaleLowerCase('ru')
    return words.every(word=>text.includes(word))
  })]).filter(([,links])=>links.length)
  return <main className="shell page section-directory">
    <header className="page-heading"><h1>Все разделы</h1></header>
    <label className="directory-query"><span>Найти раздел</span><span className="directory-search"><Search size={18} aria-hidden="true"/><input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Например, перенести пост"/></span></label>
    <div className="directory-groups">{matches.map(([name,links])=><section key={name}><h2>{name}</h2>
      <ul>{links.map(([label,href,description])=><li key={href}><a href={href} aria-label={label} aria-describedby={'hint-'+href.slice(1).replaceAll('/','-')}><span><strong>{label}</strong><small id={'hint-'+href.slice(1).replaceAll('/','-')}>{description}</small></span><ArrowRight size={16} aria-hidden="true"/></a></li>)}</ul>
    </section>)}</div>
    {!matches.length&&<p role="status">Разделов по этому запросу нет. <button type="button" className="text-action" onClick={()=>setQuery('')}>Показать все разделы</button></p>}
  </main>
}
