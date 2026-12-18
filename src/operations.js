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

export function eligibleBundles(options = []) {
  return options
    .filter(item => item.state === 'AVAILABLE' && item.missionState === null)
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

export function validateRequestDraft(siteId, quantityInput) {
  if (!getReliefSite(siteId)) {
    return { valid: false, quantity: null, error: 'Select one of the six canonical relief sites.' }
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
    committed: options.filter(task => task.missionState === 'DRAFT' || task.missionState === 'APPROVED')
      .reduce((count, task) => count + task.blankets, 0),
    waiting: volunteerTasks(options).available.length,
    claimed: options.filter(task => task.state === 'CLAIMED').length,
  }
}
