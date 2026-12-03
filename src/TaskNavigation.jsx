export function TaskNavigation({label,section,links}){
  return <nav className="task-navigation" aria-label={label}>{links.map(([href,text])=>
    <a key={href} href={href} aria-current={section===href?'page':undefined}>{text}</a>)}</nav>
}
