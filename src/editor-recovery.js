export function recoveryKey(userId) {
  return 'contentmanager.editor.pending.' + userId
}

// Keep the in-flight save replayable without storing two copies of attached previews.
export function pendingSave(attempt, draft) {
  if (!attempt) return undefined
  const previous = {}
  const added = []
  for (const key of Object.keys(attempt.draft)) {
    if (attempt.draft[key] !== draft[key]) previous[key] = attempt.draft[key]
  }
  for (const key of Object.keys(draft)) {
    if (!Object.hasOwn(attempt.draft,key)) added.push(key)
  }
  return {id:attempt.id, previous, added}
}

export function replaySave(record) {
  if (!record?.attempt) return null
  const {id,previous,added} = record.attempt
  const draft = {...record.draft,...previous}
  for (const key of added) delete draft[key]
  return {id,draft}
}

export function readRecovery(workspace, posts) {
  try {
    const record = JSON.parse(sessionStorage.getItem(recoveryKey(workspace.user.id)))
    if (!record || typeof record.id !== 'string') return null
    const draft = record.draft
    if (!draft || typeof draft.title !== 'string' || typeof draft.body !== 'string' ||
        !Array.isArray(draft.platforms) || !workspace.organizations.some(org =>
          org.id === draft.organization && ['admin', 'editor', 'approver'].includes(org.role))) return null
    const saved = posts.find(post => post.id === record.id)
    if (saved && saved.organization !== draft.organization) return null
    const post = saved ?? {
      title: '', body: '', tag: '', date: '', time: '', status: 'draft',
      organization: draft.organization, platforms: draft.platforms,
    }
    if (record.attempt && saved?.lastEditorSaveId === record.attempt.id &&
        saved.revision === (record.revision ?? 0) + 1) {
      const sent = replaySave(record).draft
      const status = ['ready','published'].includes(sent.status) ? 'review' : sent.status
      if (saved.status === status) {
        const newerEdits = Object.keys(record.attempt.previous).length || record.attempt.added.length
        return {post, id:record.id, revision:saved.revision, ...(newerEdits ? {draft} : {}), conflict:false}
      }
    }
    return { post, ...record, conflict: saved?.revision !== record.revision }
  } catch {
    return null
  }
}

export function writeRecovery(userId, record) {
  try {
    const key = recoveryKey(userId)
    if (record) sessionStorage.setItem(key, JSON.stringify(record))
    else sessionStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
