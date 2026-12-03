import {useRef} from 'react'
import {Menu,X} from 'lucide-react'

const groups=[
  ['Ежедневная работа',[['Обзор','#overview'],['Календарь','#calendar'],['Входящие','#intake'],['Уведомления','#notifications'],['Публикации','#search/publication'],['Банк идей','#calendar/bank'],['На согласовании','#overview/review']]],
  ['Анализ',[['Аналитика','#analytics'],['Отчёты','#analytics/reports']]],
  ['Ресурсы',[['Шаблоны','#templates'],['Информационные поводы','#events'],['Экологический календарь','#calendar/ecology'],['Мониторинг источников','#settings/monitoring'],['Медиатека','#media'],['База знаний','#knowledge']]],
  ['Управление',[['Организации и каналы','#settings'],['Рубрики','#settings/rubrics',true],['Контент-матрица','#calendar/matrix'],['Регулярные публикации','#calendar/series'],['Производственные сценарии','#settings/processes'],['Пакетная подготовка','#settings/batches'],['Автономное планирование','#settings/planning'],['Сотрудники','#settings/staff',true],['ИИ по каналам','#settings/ai',true],['Общий каталог моделей ИИ','#settings/ai-models','workspace'],['Очередь заданий','#jobs'],['Управление доставкой','#settings/delivery']]]
]

export function revealWorkspaceTarget(name,container=document){
  if(!/^[a-z]+$/.test(name))return
  const target=container.querySelector('[data-workspace-target="'+name+'"]')
  if(!target)return
  const details=target.matches('details')?target:target.querySelector(':scope > details')
  if(details)details.open=true
  target.scrollIntoView({block:'start'})
  const control=details?.querySelector('summary')??target
  if(!control.hasAttribute('tabindex') && control.tagName!=='SUMMARY')control.tabIndex=-1
  control.focus({preventScroll:true})
}

export function WorkspaceMenu({admin,workspaceAdmin,section}){
  const dialog=useRef(null)
  return <><button type="button" className="workspace-menu-toggle" aria-label="Открыть меню разделов" aria-haspopup="dialog"
    onClick={()=>dialog.current.showModal()}><Menu size={18} aria-hidden="true"/><span>Все разделы</span></button>
    <dialog ref={dialog} className="workspace-drawer" aria-label="Меню разделов" onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
      <div className="workspace-drawer-content"><header><strong>Разделы</strong><button className="icon-button" aria-label="Закрыть меню" onClick={()=>dialog.current.close()}><X size={18}/></button></header>
        <nav>{groups.map(([group,items])=><section key={group}><h2>{group}</h2>{items.filter(([, ,restricted])=>restricted==='workspace'?workspaceAdmin:!restricted||admin).map(([label,route])=>
          <a key={route} href={route} aria-current={(section||'#calendar')===route?'page':undefined} onClick={()=>{
            dialog.current.close()
            if(section===route)requestAnimationFrame(()=>revealWorkspaceTarget(route.split('/')[1]||''))
          }}>{label}</a>)}</section>)}</nav>
      </div>
    </dialog></>
}
