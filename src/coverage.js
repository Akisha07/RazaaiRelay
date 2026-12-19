// Prefer a whole-bag match across all hubs. For equal choices, visit larger
// bags then stable IDs first. Descending sums use each physical bag once.
// If no match exists, fill largest-first with at most one repack.
export function allocationPlan(free, target) {
  if (!Number.isSafeInteger(target) || target < 1 || target > 100000) return null
  const bags = [...free].filter(b => b.state === 'AVAILABLE' && b.missionState === null)
    .sort((a, b) => b.blankets - a.blankets || a.taskId.localeCompare(b.taskId))
  const available = bags.reduce((n,b) => n + b.blankets, 0)
  if (!available) return null
  if (available <= target) return { whole: bags, total: available }
  const last = new Int32Array(target + 1).fill(-1)
  last[0] = 0
  for (const [i, bag] of bags.entries()) {
    for (let n = target; n >= bag.blankets; n--) {
      if (last[n] < 0 && last[n - bag.blankets] >= 0) last[n] = i
    }
    if (last[target] >= 0) {
      const whole = []
      for (let n = target; n > 0;) {
        const match = bags[last[n]]
        whole.push(match)
        n -= match.blankets
      }
      return { whole: whole.reverse(), total: target }
    }
  }
  const whole = []
  let remaining = target
  for (const parent of bags) {
    if (parent.blankets > remaining) {
      return { whole, total: target, parent, bags: [remaining, parent.blankets - remaining] }
    }
    whole.push(parent)
    remaining -= parent.blankets
  }
  return null
}

export function siteCoverage(request, missions) {
  const tasks = missions.filter(m => m.requestId === request.requestId && m.siteId === request.siteId &&
    m.state !== 'CANCELLED').flatMap(m => m.tasks)
  const count = states => tasks.reduce((n,t) => n + (states.includes(t.state) ? t.blankets : 0), 0)
  const reserved = count(['AVAILABLE', 'CLAIMED'])
  const transit = count(['PICKED_UP'])
  const delivered = count(['DELIVERED'])
  const committed = reserved + transit
  const outstanding = Math.max(0, request.requestedQuantity - delivered)
  const unallocated = Math.max(0, outstanding - committed)
  if (committed !== request.activeCoverageQuantity || delivered !== request.deliveredQuantity ||
      unallocated !== request.uncoveredQuantity) return null
  return { reserved, transit, committed, delivered, outstanding, unallocated }
}
