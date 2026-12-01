import {useEffect,useState} from 'react'
import {api} from './Access'

export function useRevisionTasks() {
  const [tasks,setTasks]=useState([])
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true,request=0
    async function refresh() {
      const current=++request
      try {
        const rows=await api('/revision-tasks')
        if(active && current===request){setTasks(rows);setError('')}
      } catch(e){if(active && current===request)setError(e.message)}
    }
    refresh()
    const timer=setInterval(refresh,60000)
    window.addEventListener('revision-tasks-changed',refresh)
    window.addEventListener('focus',refresh)
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('revision-tasks-changed',refresh);window.removeEventListener('focus',refresh)}
  },[])
  return {tasks,error}
}

export function AssignmentFields({org,assignee,due,onAssignee,onDue,optional=false}) {
  const [people,setPeople]=useState([])
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    api('/organizations/'+encodeURIComponent(org)+'/task-assignees').then(rows=>{if(active)setPeople(rows)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[org])
  return <>
    <label>Исполнитель доработки<select value={assignee} onChange={e=>onAssignee(e.target.value)}>
      <option value="">{optional?'Без нового назначения':'Выберите сотрудника'}</option>
      {people.map(person=><option key={person.id} value={person.id}>{person.login}</option>)}
    </select></label>
    {assignee && <label>Срок доработки<input type="date" value={due} onChange={e=>onDue(e.target.value)}/></label>}
    {error && <small role="alert">{error}</small>}
  </>
}

export function RevisionTask({task,org,canApprove}) {
  const [assignee,setAssignee]=useState(task.assignee)
  const [due,setDue]=useState(task.due)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function save() {
    setBusy(true)
    try {
      await api('/posts/'+task.material_id+'/revision-task','PATCH',{revision:task.revision,assignee,due})
      window.dispatchEvent(new Event('revision-tasks-changed'))
    } catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  return <section aria-label="Задача на доработку">
    <strong>Доработка версии {task.returned_revision}</strong>
    <p>{task.login} · до <time dateTime={task.due}>{task.due}</time></p>
    <p className="whitespace-pre-wrap">{task.reason}</p>
    {canApprove && <details><summary>Изменить назначение</summary>
      <AssignmentFields org={org} assignee={assignee} due={due} onAssignee={setAssignee} onDue={setDue}/>
      <button type="button" className="secondary" disabled={busy || !due || !assignee} onClick={save}>Сохранить назначение</button>
    </details>}
    {error && <small role="alert">{error}</small>}
  </section>
}
