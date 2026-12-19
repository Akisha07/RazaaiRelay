import { getReliefSite } from './geography.js'

export const MAX_REQUEST_QUANTITY = 100000

// The pilot has three indivisible packages. Enumerate their subsets, then
// prefer least excess, fewer pickups and finally ascending stable task IDs.
export function findSupplies(options, required) {
  if (!Number.isSafeInteger(required) || required < 1) throw new Error('Enter a positive whole number.')
  const free = eligibleBundles(options)
  const available = free.reduce((sum, item) => sum + item.blankets, 0)
  if (available < required) return { available, shortage: required - available, packages: [], total: 0 }
  const choices = [{ total: 0, packages: [] }]
  for (const item of free) {
    choices.push(...choices.map(choice => ({
      total: choice.total + item.blankets,
      packages: [...choice.packages, item],
    })))
  }
  const best = choices.filter(choice => choice.total >= required).sort((a, b) => {
    const difference = a.total - b.total || a.packages.length - b.packages.length
    if (difference) return difference
    const index = a.packages.findIndex((item, i) => item.taskId !== b.packages[i].taskId)
    return index < 0 ? 0 : a.packages[index].taskId < b.packages[index].taskId ? -1 : 1
  })[0]
  return { ...best, available, shortage: 0, excess: best.total - required }
}

export function eligibleBundles(options = [], cityId) {
  return options
    .filter(item => item.state === 'AVAILABLE' && item.missionState === null &&
      (!cityId || item.cityId === cityId))
    .sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
}

export function selectedBundleList(bundles = [], selectedTaskIds = []) {
  const chosen = new Set(selectedTaskIds)
  return bundles.filter(bundle => chosen.has(bundle.taskId))
}

export function selectedCoverage(bundles = [], selectedTaskIds = []) {
  return selectedBundleList(bundles, selectedTaskIds)
    .reduce((sum, bundle) => sum + bundle.blankets, 0)
}

export function validateRequestDraft(siteId, quantityInput, extraSites) {
  if (!getReliefSite(siteId, extraSites)) {
    return { valid: false, quantity: null, error: 'Select a valid relief site.' }
  }
  const trimmed = String(quantityInput ?? '').trim()
  if (!trimmed) {
    return { valid: false, quantity: null, error: 'Enter the number of blankets requested.' }
  }
  const quantity = Number(trimmed)
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_REQUEST_QUANTITY) {
    return { valid: false, quantity: null, error: 'Enter a whole number between 1 and 100,000 blankets.' }
  }
  return { valid: true, quantity, error: null }
}

export function buildCreateRequestPayload({ siteId, requestedQuantity, clientRequestId }) {
  return {
    siteId,
    requestedQuantity,
    clientRequestId,
  }
}

export function validateLinkedMissionSelection(request, bundles = [], selectedTaskIds = []) {
  if (!request || request.status !== 'OPEN') {
    return { valid: false, coverage: 0, error: 'No open relief request is selected at this site.' }
  }
  if (request.uncoveredQuantity <= 0) {
    return { valid: false, coverage: 0, error: 'This request currently has 0 uncovered blankets.' }
  }
  if (!Array.isArray(selectedTaskIds) || selectedTaskIds.length === 0) {
    return { valid: false, coverage: 0, error: 'Select one or more available blanket bundles.' }
  }
  const matched = selectedBundleList(bundles, selectedTaskIds)
  if (matched.length !== selectedTaskIds.length) {
    return { valid: false, coverage: 0, error: 'One or more selected bundles are no longer available.' }
  }
  if (matched.some(t => t.cityId && t.cityId !== request.cityId)) {
    return { valid: false, coverage: 0, error: 'Choose bags from the destination city.' }
  }
  const coverage = matched.reduce((sum, bundle) => sum + bundle.blankets, 0)
  if (coverage > request.uncoveredQuantity) {
    return {
      valid: false,
      coverage,
      error: `Selected coverage (${coverage} blankets) exceeds uncovered demand (${request.uncoveredQuantity} blankets).`,
    }
  }
  return { valid: true, coverage, error: null }
}

export function buildLinkedMissionPayload({ request, selectedTaskIds }) {
  return {
    requestId: request.requestId,
    siteId: request.siteId,
    expectedRequestVersion: request.version,
    taskIds: [...selectedTaskIds],
  }
}

export function formatEvidenceStatus(evidenceStatus) {
  if (evidenceStatus === 'DEMO') return 'DEMO · Fictional training request'
  if (evidenceStatus === 'COORDINATOR_ENTERED') return 'Coordinator-entered (not independently verified)'
  return evidenceStatus || 'Unknown'
}

export function formatLinkedMissionConflict(error, refreshedRequest, refreshedBundles = []) {
  const base = error?.message || 'Request or bundle availability changed.'
  const availableBlankets = refreshedBundles.reduce((sum, bundle) => sum + bundle.blankets, 0)
  if (!refreshedRequest) {
    return `${base} Refreshed state: no open request found at this site; ${availableBlankets} blankets currently available.`
  }
  return `${base} Refreshed state: v${refreshedRequest.version}, ${refreshedRequest.uncoveredQuantity} uncovered blankets, ${availableBlankets} blankets available.`
}

export function volunteerTasks(pickups) {
  return {
    available: pickups.filter(task => task.state === 'AVAILABLE' && task.missionState === 'APPROVED'),
    mine: pickups.filter(task => task.mine && ['CLAIMED', 'PICKED_UP'].includes(task.state)),
  }
}

export function overview({ inventory, options }) {
  const sum = field => inventory.reduce((count, point) => count + point[field], 0)
  return {
    total: sum('total'),
    free: sum('available'),
    committed: options.filter(task => task.state !== 'DELIVERED' && ['DRAFT', 'APPROVED'].includes(task.missionState))
      .reduce((count, task) => count + task.blankets, 0),
    waiting: volunteerTasks(options).available.length,
    claimed: options.filter(task => task.state === 'CLAIMED').length,
  }
}

// Enumerate non-empty subsets of free bundles up to maxNeed (never exceeding demand),
// ranking exact matches first, preferring single collection points, then fewer pickups.
export function planSupplyCombinations(bundles = [], maxNeed = 0) {
  if (!Number.isSafeInteger(maxNeed) || maxNeed < 1 || !Array.isArray(bundles) || bundles.length === 0) {
    return { exact: [], partial: [] }
  }
  const sorted = [...bundles].sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0))
  const candidates = []
  const capped = sorted.slice(0, 12)
  const limit = 1 << capped.length
  for (let mask = 1; mask < limit; mask += 1) {
    const picked = []
    let total = 0
    for (let i = 0; i < capped.length; i += 1) {
      if (mask & (1 << i)) {
        picked.push(capped[i])
        total += capped[i].blankets
      }
    }
    if (total <= maxNeed) {
      const pointCount = new Set(picked.map(item => item.pointId)).size
      candidates.push({
        bundles: picked,
        total,
        pointCount,
        isExact: total === maxNeed,
        taskIds: picked.map(item => item.taskId),
      })
    }
  }
  const compare = (a, b) => (
    (b.total - a.total)
    || (a.pointCount - b.pointCount)
    || (a.bundles.length - b.bundles.length)
    || a.taskIds.join(',').localeCompare(b.taskIds.join(','))
  )
  return {
    exact: candidates.filter(c => c.isExact).sort(compare),
    partial: candidates.filter(c => !c.isExact).sort(compare),
  }
}

/**
 * Computes mutually exclusive ledger counts for one AWS collection point.
 * Claimed but uncollected bundles remain Reserved; only PICKED_UP enters With volunteers.
 */
export function awsPointLedgerCounts(point = {}) {
  const free = Number(point.available) || 0
  const reserved = (Number(point.reserved) || 0) + (Number(point.approved) || 0) + (Number(point.claimed) || 0)
  const withVolunteers = Number(point.pickedUp) || 0
  const delivered = Number.isSafeInteger(point.delivered) ? point.delivered : null
  return {
    free,
    reserved,
    withVolunteers,
    delivered,
    knownTotal: free + reserved + withVolunteers + (delivered ?? 0),
  }
}

// Derive the four-state ledger strictly from deployed GET /missions data.
// Preserve unknown delivery counts when connected to a pre-handoff Lambda.
export function deriveAwsFourStateLedger(liveData) {
  if (!liveData) return null
  const inventory = Array.isArray(liveData.inventory) ? liveData.inventory : []
  const options = Array.isArray(liveData.options) ? liveData.options : []
  const missions = Array.isArray(liveData.missions) ? liveData.missions : []

  const pointTotals = inventory.map(point => awsPointLedgerCounts(point))
  const free = pointTotals.reduce((total, point) => total + point.free, 0)
  const reserved = pointTotals.reduce((total, point) => total + point.reserved, 0)
  const withVolunteers = pointTotals.reduce((total, point) => total + point.withVolunteers, 0)

  const freeBundles = eligibleBundles(options)
  const reservedRecords = options.filter(
    opt => opt.state === 'CLAIMED' || (opt.state === 'AVAILABLE' && ['DRAFT', 'APPROVED'].includes(opt.missionState)),
  )
  const delivered = pointTotals.length && pointTotals.every(p => p.delivered !== null)
    ? pointTotals.reduce((sum, p) => sum + p.delivered, 0) : null
  const withVolunteerRecords = options.filter(opt => opt.state === 'PICKED_UP')

  return {
    free,
    reserved,
    withVolunteers,
    delivered,
    deliveredUnavailableReason: delivered === null ? 'Full reconciliation is not yet supported by this backend.' : null,
    knownTotal: free + reserved + withVolunteers + (delivered ?? 0),
    details: {
      free: freeBundles,
      reserved: reservedRecords,
      withVolunteers: withVolunteerRecords,
      delivered: missions.flatMap(m => (m.tasks ?? []).filter(t => t.state === 'DELIVERED')
        .map(t => ({ ...t, destination: m.destination }))).sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt)),
      missions,
    },
  }
}

// Display scope only. A bag always follows its collection point, including after handoff.
export function inventoryScope(data, city) {
  if (!data || city === 'all') return data
  const inventory = data.inventory.filter(p => (p.cityId || 'historical') === city)
  const points = new Set(inventory.map(p => p.id))
  const matches = bag => points.has(bag.pointId)
  return {
    inventory, options: data.options.filter(matches),
    missions: data.missions.map(m => ({ ...m, tasks: m.tasks.filter(matches) })).filter(m => m.tasks.length),
  }
}

export function custodyStage(task) {
  if (task.state === 'DELIVERED') return 'Handoff reported'
  if (task.state === 'PICKED_UP') return task.arrivedAt ? 'Arrived' : 'Collected'
  return task.state === 'CLAIMED' ? 'Claimed' : 'Available'
}

export function arrivalLabel(task) {
  return task.arrival?.method === 'LOCATION_SUPPORTED' ? 'Location-supported arrival'
    : task.arrival?.method === 'MANUAL_REPORTED' ? 'Manually reported arrival' : 'Earlier arrival report · method unknown'
}

export function missingCustody(task) {
  return [['assignmentId', 'current assignment'], ['claimId', 'claim record'],
    ['pickedUpAt', 'collection time'], ['labelCode', 'package label'], ['destination', 'destination']]
    .filter(([key]) => !task[key]).map(([, label]) => label)
}


// Preserve the existing evidence ranking within each operational group.
export function orderByCoverage(rows) {
  const group = row => row.unmet > 0 ? 0 : !row.awsRequest ? 1 : 2
  return [...rows].sort((a, b) => group(a) - group(b))
}
