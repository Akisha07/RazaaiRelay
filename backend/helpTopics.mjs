// Shared by the local guide and optional server classifier. Values are existing
// React tab names, never URLs, callbacks, parameters or write operations.
const coordinator = {
  change: 'Sites', custody: 'Missions', labels: 'Missions',
  observe: 'Sites',
  review: 'Field reports',
  verified: 'Sites',
  request: 'Sites',
  uncovered: 'Sites',
  stock: 'Sites',
  repack: 'Sites',
  plan: 'Sites',
  approve: 'Missions',
  supplies: 'Supplies',
}
const volunteer = {
  collection: 'Tasks', available: 'Tasks',
  report: 'Report',
  propose: 'Report',
  claim: 'Tasks',
  scan: 'Tasks',
  problem: 'Tasks',
  arrival: 'Tasks',
  distribution: 'Tasks',
  history: 'History',
}

export function destinations(role) {
  return role === 'Volunteer' ? volunteer : role === 'Coordinator' ? coordinator : {}
}

export function destination(role, topic) {
  const tabs = destinations(role)
  return typeof topic === 'string' && Object.hasOwn(tabs, topic) ? tabs[topic] : null
}

export function validatedTopic(role, result) {
  if (!result || Object.keys(result).length !== 1 || !destination(role, result.topic)) return null
  return result.topic
}
