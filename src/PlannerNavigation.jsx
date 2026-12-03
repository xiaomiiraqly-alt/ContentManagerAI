import {Bell,BookOpen,Building2,CalendarDays,ChartNoAxesColumn,Images,Inbox,LayoutDashboard,Lightbulb,LogOut,Menu,NotebookPen,Search,Settings2} from 'lucide-react'
import './nav-ux.css'

const everyday=[
  ['#calendar','Календарь',CalendarDays],['#intake','Входящие',Inbox],
  ['#calendar/bank','Банк идей',Lightbulb],['#overview','Обзор',LayoutDashboard],
]
const resources=[
  ['#media','Медиатека',Images],['#knowledge','База знаний',BookOpen],
  ['#analytics','Аналитика',ChartNoAxesColumn],['#settings','Настройки',Settings2],
]
const directory=['#sections','Все разделы',Menu]
const mobile=[everyday[0],everyday[1],['#search','Поиск',Search],everyday[3],directory]
const desktopGroups=new Set([...everyday,...resources].map(([href])=>href).concat('#search','#notifications'))
const mobileGroups=new Set(mobile.map(([href])=>href).concat('#notifications'))

export function PlannerNavigation({workspace,organization,section,origin,onOrganization,logout}){
  const page=section||'#calendar'
  const context=page.startsWith('#post/')?(origin||'#calendar'):page
  const root=context==='#search/document'?'#knowledge':context.split('/')[0]
  const desktopRoot=context==='#calendar/bank'?'#calendar/bank':root
  const desktopGroup=desktopGroups.has(desktopRoot)?desktopRoot:'#sections'
  const mobileGroup=mobileGroups.has(root)?root:'#sections'
  function current(href,group){
    if(page===href)return 'page'
    if(group===href)return 'location'
  }
  function navigationLink([href,label,Icon],group){
    return <a key={href} href={href} aria-current={current(href,group)}>
      <Icon size={18} strokeWidth={1.65} aria-hidden="true"/><span>{label}</span></a>
  }
  return <>
    <header className="topbar work-rail">
      <a className="work-brand" href="#calendar"><NotebookPen size={25} strokeWidth={1.7} aria-hidden="true"/><span>Пресс-служба</span></a>
      <a className="rail-search" href="#search" aria-keyshortcuts="Control+k Meta+k" aria-current={current('#search',desktopGroup)}><Search size={17} aria-hidden="true"/><span>Поиск</span><kbd>Ctrl K</kbd></a>
      <nav aria-label="Разделы" className="rail-group">{everyday.map(item=>navigationLink(item,desktopGroup))}</nav>
      <nav aria-label="Ресурсы и управление" className="rail-group resource-links">{resources.map(item=>navigationLink(item,desktopGroup))}{navigationLink(directory,desktopGroup)}</nav>
      <div className="work-account">
        <a href="#notifications" className="rail-alerts" aria-label="Уведомления" aria-current={current('#notifications',desktopGroup)}><Bell size={17} aria-hidden="true"/><span>Уведомления</span></a>
        <label className="rail-org"><Building2 size={16} aria-hidden="true"/><select className="org-select" aria-label="Организация" value={organization} onChange={e=>onOrganization(e.target.value)}>
          <option value="all">Все организации</option>{workspace.organizations.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
        <button type="button" className="rail-exit" onClick={logout} aria-label="Выйти"><LogOut size={16} aria-hidden="true"/><span>Выйти</span></button>
      </div>
    </header>
    <nav className="work-mobile-nav" aria-label="Основная навигация">{mobile.map(item=>navigationLink(item,mobileGroup))}</nav>
  </>
}
