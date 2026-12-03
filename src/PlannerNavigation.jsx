import {Bell, BookOpen, Building2, CalendarDays, ChartNoAxesColumn, Images, Inbox, Layers2, LayoutDashboard, LogOut, Search, Settings2} from 'lucide-react'
import {WorkspaceMenu} from './WorkspaceMenu'

const primaryLinks = [
  ['#calendar', 'Календарь', CalendarDays],
  ['#overview', 'Обзор', LayoutDashboard],
  ['#search', 'Поиск', Search],
  ['#analytics', 'Аналитика', ChartNoAxesColumn],
  ['#settings', 'Настройки', Settings2],
]
const libraryLinks = [
  ['#intake', 'Входящие', Inbox],
  ['#notifications', 'Уведомления', Bell],
  ['#media', 'Медиатека', Images],
  ['#knowledge', 'База знаний', BookOpen],
]

export function PlannerNavigation({workspace, organization, section, onOrganization, logout}) {
  const active = section.split('/')[0] || '#calendar'
  const admin = workspace.organizations.some(org => org.role === 'admin' && (organization === 'all' || org.id === organization))
  const workspaceAdmin=workspace.organizations.length>0 && workspace.organizations.every(org=>org.role==='admin')
  const link = ([href, label, Icon]) => <a key={href} href={href} aria-current={active === href ? 'page' : undefined}
    aria-keyshortcuts={href === '#search' ? 'Control+k Meta+k' : undefined}>
    <Icon size={18} strokeWidth={1.7} aria-hidden="true"/><span>{label}</span>
  </a>
  return <header className="topbar planner-navigation">
    <a className="planner-brand" href="#calendar"><span className="planner-mark"><Layers2 size={23} aria-hidden="true"/></span>Пресс-служба</a>
    <nav className="planner-primary" aria-label="Разделы">{primaryLinks.map(link)}</nav>
    <nav className="planner-library" aria-label="Материалы и ресурсы">{libraryLinks.map(link)}</nav>
    <WorkspaceMenu section={section} admin={admin} workspaceAdmin={workspaceAdmin}/>
    <div className="planner-account">
      <label className="planner-organization"><Building2 size={17} aria-hidden="true"/>
        <select className="org-select" aria-label="Организация" value={organization} onChange={e=>onOrganization(e.target.value)}>
          <option value="all">Все организации</option>
          {workspace.organizations.map(org=><option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>
      <button className="planner-logout" type="button" onClick={logout} aria-label="Выйти"><LogOut size={17} aria-hidden="true"/><span>Выйти</span></button>
    </div>
  </header>
}
