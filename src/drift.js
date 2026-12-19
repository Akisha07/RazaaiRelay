import { regionalTasks } from '../backend/places.mjs'
import { eligibleBundles, planSupplyCombinations } from './operations.js'

// Fixed pilot labels are identifiers, never pickup credentials.
const STATIC_BAG_CODES = { 'bundle-001': 'M6K', 'bundle-002': 'M4P', 'bundle-003': 'C8T' }
export const bagCode = id => STATIC_BAG_CODES[id]
  ?? regionalTasks.find(t => t.bundleId === id)?.code
  ?? (/-bag-([A-Z0-9]{2,8})$/i.exec(String(id || ''))?.[1]?.toUpperCase() || 'Unlabelled')
const sum = rows => rows.reduce((n, row) => n + row.blankets, 0)
const best = (bags, limit) => {
  const { exact, partial } = planSupplyCombinations(bags, limit)
  return exact[0] ?? partial[0] ?? { bundles: [], total: 0 }
}

// Indivisible bags. Prefer the smallest whole-mission release
// covering the excess, then fewer cancellations and stable mission ID order.
export function adjustment(request, data, target, requests) {
  const active = data.missions.filter(m => m.requestId === request.requestId && m.state !== 'CANCELLED')
    .sort((a, b) => a.missionId.localeCompare(b.missionId))
  const tasks = active.flatMap(m => m.tasks).filter(t => t.state !== 'DELIVERED')
  const collected = sum(tasks.filter(t => t.state === 'PICKED_UP'))
  const claimed = sum(tasks.filter(t => t.state === 'CLAIMED'))
  const free = eligibleBundles(data.options, request.cityId)
  const balances = { active, collected, claimed, reserved: sum(tasks) - collected, free: sum(free) }
  if (sum(tasks) !== request.activeCoverageQuantity) return { ...balances, error: 'Coverage changed. Refresh before approving.' }
  if (!Number.isSafeInteger(target) || target < 0 || target > 100000) return { ...balances, error: 'Enter a whole number from 0 to 100,000.' }
  if (target < request.deliveredQuantity) {
    return {
      ...balances,
      error: `Cannot reduce below ${request.deliveredQuantity} blankets already reported handed off. Recorded distribution history cannot be silently changed.`,
    }
  }
  const excess = sum(tasks) + request.deliveredQuantity - target
  let choices = [{ ids: [], released: [] }]
  for (const mission of active) {
    if (mission.tasks.some(t => t.state !== 'AVAILABLE')) continue
    choices = choices.concat(choices.map(c => ({
      ids: [...c.ids, mission.missionId], released: [...c.released, ...mission.tasks],
    })))
  }
  const choice = choices.filter(c => sum(c.released) >= excess)
    .sort((a, b) => sum(a.released) - sum(b.released) || a.ids.length - b.ids.length)[0]
  if (!choice) {
    return {
      ...balances,
      error: `Locked missions prevent this reduction: ${claimed + collected} blankets are claimed or collected by volunteers (and any sibling bags on those missions must stay together). Only unclaimed whole missions can be cancelled.`,
    }
  }
  const after = sum(tasks) - sum(choice.released)
  const pool = [...choice.released, ...free]
  const rebook = best(pool, target - request.deliveredQuantity - after)
  const remaining = pool.filter(t => !rebook.bundles.includes(t))
  const options = requests.filter(r => r.siteId !== request.siteId && r.cityId === request.cityId && r.uncoveredQuantity > 0)
    .map(r => ({ siteId: r.siteId, ...best(remaining, r.uncoveredQuantity) })).filter(o => o.total)
  return { ...balances, ...choice, after, rebook, options }
}

// Never add a pre-handoff headcount back to delivered stock.
export function flagEarlierCounts(observations, events) {
  const last = new Map()
  for (const e of events) {
    if (e.action === 'deliver') last.set(e.siteId, Math.max(e.at, last.get(e.siteId) ?? 0))
  }
  return observations.map(o => last.get(o.siteId) >= o.reportedAt ? { ...o, beforeHandoff: true } : o)
}

export function drift(request, report) {
  if (!request || !report || report.verification === 'Rejected' || report.beforeHandoff) return null
  const difference = request.outstandingQuantity - report.peopleLacking
  const surplus = request.activeCoverageQuantity - report.peopleLacking
  return difference ? { difference, surplus, target: report.peopleLacking + request.deliveredQuantity } : null
}

/**
 * Compares the latest verified field report (people) against the existing
 * blanket request (blankets) without treating units as interchangeable or
 * mixing mission coverage gaps into the headcount difference.
 */
export function compareFieldAndRequest(request, history = []) {
  const latest = history[0] ?? null
  const verified = history.find(o => o.verification === 'Verified') ?? null
  const fieldPeople = verified ? verified.peopleLacking : null
  const requestedBlankets = request ? request.requestedQuantity : null
  const deliveredBlankets = request ? request.deliveredQuantity : 0
  const outstandingBlankets = request ? request.outstandingQuantity : null
  const requestDiff = verified && request ? verified.peopleLacking - request.requestedQuantity : null
  const outstandingDiff = verified && request ? verified.peopleLacking - request.outstandingQuantity : null
  const unverifiedPending = Boolean(latest && latest.verification === 'Unverified')
  const peopleLabel = n => `${n} ${n === 1 ? 'person' : 'people'}`
  const blanketLabel = n => `${n} ${n === 1 ? 'blanket' : 'blankets'}`

  let summary = 'No verified field report yet.'
  if (verified && request) {
    if (requestDiff === 0) {
      summary = `Latest verified field count (${peopleLabel(verified.peopleLacking)}) matches the approved request (${blanketLabel(request.requestedQuantity)}).`
    } else {
      const gap = Math.abs(requestDiff)
      const direction = requestDiff < 0 ? 'fewer than' : 'more than'
      summary = `Latest verified field count is ${peopleLabel(verified.peopleLacking)}, which is ${gap} ${direction} the approved request of ${blanketLabel(request.requestedQuantity)}${deliveredBlankets ? ` (${blanketLabel(outstandingBlankets)} still awaiting handoff)` : ''}. People counted and approved blankets are tracked separately.`
    }
  } else if (verified) {
    summary = `Latest verified field count is ${peopleLabel(verified.peopleLacking)}. No approved blanket request exists yet.`
  } else if (request) {
    summary = `Approved request is ${blanketLabel(request.requestedQuantity)}. No coordinator-verified field report is on record.`
  }

  return {
    latest,
    verified,
    fieldPeople,
    requestedBlankets,
    deliveredBlankets,
    outstandingBlankets,
    requestDiff,
    outstandingDiff,
    unverifiedPending,
    summary,
  }
}
