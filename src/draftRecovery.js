// Local display aid only. No tokens, notes, claim identifiers or executable requests.
const key = 'razaai-draft-review'
function subject(token) {
  const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
  const { sub } = JSON.parse(atob(payload))
  if (!sub || typeof sub !== 'string') throw Error('Unknown account')
  return sub
}

export function rememberSelection(token, siteId, taskIds, storage) {
  try {
    storage ??= window.sessionStorage
    if (!taskIds.length) return storage.removeItem(key)
    storage.setItem(key, JSON.stringify({ owner: subject(token), siteId, taskIds, until: Date.now() + 900000 }))
  } catch { /* Storage may be blocked. Never block sign-in or a manual review. */ }
}

export function takeSelection(token, data, storage) {
  try {
    storage ??= window.sessionStorage
    const saved = JSON.parse(storage.getItem(key))
    storage.removeItem(key)
    if (saved?.until > Date.now() && saved.owner === subject(token)) {
      const bags = (data.options ?? []).filter(o => saved.taskIds.includes(o.taskId))
      if (bags.length) return { siteId: saved.siteId, bags }
    }
  } catch { /* Ignore unavailable or malformed local data. */ }
  return null
}
