import { formatIstTimestamp } from './weather.js'

export const FEATURED_DEMO_SITE_IDS = Object.freeze([
  'delhi-chandni-chowk',
  'delhi-kashmere-gate',
  'mumbai-andheri-east',
  'mumbai-kurla',
])

const FEATURED_SET = new Set(FEATURED_DEMO_SITE_IDS)
const HIDDEN_SITES_STORAGE_KEY = 'razaai-demo-hidden-sites-v1'

export function isFeaturedDemoSite(siteId) {
  return FEATURED_SET.has(siteId)
}

export function loadBrowserHiddenSites(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return []
  try {
    const raw = storage.getItem(HIDDEN_SITES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter(id => typeof id === 'string' && id.trim()))]
  } catch {
    return []
  }
}

export function saveBrowserHiddenSites(ids, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const unique = [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.trim()))]
  if (!storage) return unique
  try {
    if (unique.length === 0) storage.removeItem(HIDDEN_SITES_STORAGE_KEY)
    else storage.setItem(HIDDEN_SITES_STORAGE_KEY, JSON.stringify(unique))
  } catch {
    // Ignore browser storage restrictions gracefully.
  }
  return unique
}

export function filterDemoSites({ rows, scope = 'featured', hiddenIds = [] }) {
  const list = Array.isArray(rows) ? rows : []
  const hiddenSet = new Set(Array.isArray(hiddenIds) ? hiddenIds : [])
  const hiddenInFeatured = list.filter(row => FEATURED_SET.has(row.site.id) && hiddenSet.has(row.site.id))
  const nonFeatured = list.filter(row => !FEATURED_SET.has(row.site.id))
  if (scope === 'all') {
    return {
      visibleRows: list,
      hiddenCount: hiddenInFeatured.length,
      otherCount: nonFeatured.length,
      showingAll: true,
    }
  }
  return {
    visibleRows: list.filter(row => FEATURED_SET.has(row.site.id) && !hiddenSet.has(row.site.id)),
    hiddenCount: hiddenInFeatured.length,
    otherCount: nonFeatured.length,
    showingAll: false,
  }
}

function missionSortTime(mission) {
  const taskTimes = Array.isArray(mission?.tasks)
    ? mission.tasks.flatMap(t => [t.deliveredAt, t.arrivedAt, t.pickedUpAt, t.claimedAt, t.recoveryAt, t.issueAt])
    : []
  const candidates = [mission?.cancelledAt, mission?.approvedAt, mission?.createdAt, ...taskTimes]
    .map(Date.parse)
    .filter(Number.isFinite)
  return candidates.length ? Math.max(...candidates) : 0
}

export function isHistoricalMission(mission) {
  if (!mission) return false
  if (mission.state === 'CANCELLED') return true
  const total = mission.progress?.total ?? 0
  const delivered = mission.progress?.delivered ?? 0
  return mission.state === 'APPROVED' && total > 0 && delivered === total
}

export function splitMissionHistory(missions, { showAllHistory = false, recentLimit = 5 } = {}) {
  const list = Array.isArray(missions) ? missions : []
  const active = []
  const historical = []
  for (const mission of list) {
    if (isHistoricalMission(mission)) historical.push(mission)
    else active.push(mission)
  }
  active.sort((a, b) => {
    const draftBias = Number(b.state === 'DRAFT') - Number(a.state === 'DRAFT')
    return draftBias || missionSortTime(b) - missionSortTime(a)
  })
  historical.sort((a, b) => missionSortTime(b) - missionSortTime(a))
  const visibleHistorical = showAllHistory ? historical : historical.slice(0, recentLimit)
  return {
    visibleMissions: [...active, ...visibleHistorical],
    activeCount: active.length,
    totalHistoricalCount: historical.length,
    visibleHistoricalCount: visibleHistorical.length,
    hiddenHistoricalCount: Math.max(0, historical.length - visibleHistorical.length),
  }
}

export function buildCustodyTimeline(task, pointName, destination, isDraft) {
  if (!task) return []
  const steps = []
  const point = pointName || 'Collection point'
  const dest = destination || 'Destination pending'

  steps.push({
    key: 'assigned',
    label: isDraft ? 'Reserved in draft at hub' : 'Assigned at hub · ' + point,
    timeLabel: null,
  })

  if (task.recoveryAt && !task.owner) {
    steps.push({
      key: 'released',
      label: 'Released for reassignment' + (task.recoveryReason ? ` (${task.recoveryReason.toLowerCase()})` : ''),
      timeLabel: formatIstTimestamp(new Date(task.recoveryAt)),
      sortAt: Date.parse(task.recoveryAt) || 0,
    })
  }

  if (task.owner && (task.claimedAt || task.state === 'CLAIMED' || task.state === 'PICKED_UP' || task.state === 'DELIVERED')) {
    steps.push({
      key: 'claimed',
      label: 'Claimed by volunteer',
      timeLabel: task.claimedAt ? formatIstTimestamp(new Date(task.claimedAt)) : 'Time unavailable',
      sortAt: Date.parse(task.claimedAt) || 0,
    })
  }

  if (task.pickedUpAt) {
    const method = task.collectionMethod === 'QR_SCANNED'
      ? 'Bag QR scanned'
      : task.collectionMethod === 'MANUAL_ID'
        ? 'Printed bag ID entered'
        : 'Earlier pickup'
    steps.push({
      key: 'pickedUp',
      label: `Collected at hub (${method})`,
      timeLabel: formatIstTimestamp(new Date(task.pickedUpAt)),
      sortAt: Date.parse(task.pickedUpAt) || 0,
    })
  }

  if (task.issue && task.issueAt) {
    steps.push({
      key: 'issue',
      label: 'Problem reported · ' + task.issue,
      timeLabel: formatIstTimestamp(new Date(task.issueAt)),
      sortAt: Date.parse(task.issueAt) || 0,
    })
  }

  if (task.arrivedAt) {
    const method = task.arrival?.method === 'LOCATION_SUPPORTED'
      ? 'Location-supported arrival'
      : task.arrival?.method === 'MANUAL_REPORTED'
        ? 'Manual arrival report'
        : 'Arrival recorded'
    steps.push({
      key: 'arrived',
      label: `${method} near ${dest}`,
      timeLabel: formatIstTimestamp(new Date(task.arrivedAt)),
      sortAt: Date.parse(task.arrivedAt) || 0,
    })
  }

  if (task.deliveredAt) {
    steps.push({
      key: 'delivered',
      label: `Volunteer-reported handoff at ${dest}`,
      timeLabel: formatIstTimestamp(new Date(task.deliveredAt)),
      sortAt: Date.parse(task.deliveredAt) || 0,
    })
  }

  return steps
}
