import { assess } from './assessment.js'
import { DISTRIBUTION_LOCATIONS } from './locations.js'

const initialSitePlanData = {
  'railway-station-area': { need: 50, picked: 10 },
  'hospital-area': { need: 40, picked: 0 },
  'construction-camp': { need: 40, picked: 0 },
}

export const inventory = 100
export const sites = DISTRIBUTION_LOCATIONS.map(({ id, name, icon }) => ({
  id,
  name,
  icon,
  ...initialSitePlanData[id],
}))
export const initialPlan = [40, 30, 30]
export const total = values => values.reduce((sum, n) => sum + n, 0)

export const initialPlanning = {
  version: 1, approved: initialPlan, needs: sites.map(site => site.need), drift: false,
}

function quantity(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError('Stock and demand must be non-negative whole numbers within safe integer limits.')
  }
  return n
}

// Inventory covers the whole distribution round. Picked means still in custody.
// Delivered units are separate, already spent and excluded from remaining unmet need.
export function allocate(approved, needs, supply = inventory, locations = sites) {
  quantity(supply)
  if (approved.length !== locations.length || needs.length !== locations.length) {
    throw new Error('Every site must have an allocation and demand.')
  }
  const rows = locations.map(({ id, picked, delivered = 0 }, i) => {
    const locked = quantity(quantity(picked) + quantity(delivered))
    const target = quantity(quantity(needs[i]) + delivered)
    const current = quantity(approved[i])
    return { id, locked, current, target, proposed: Math.max(locked, Math.min(current, target)) }
  })
  const committed = total(rows.map(row => row.locked))
  if (committed > supply) throw new Error('Physical commitments exceed inventory.')
  if (rows.some(row => row.current < row.locked)) throw new Error('Approved allocation is below physical commitments.')
  if (total(approved) > supply) throw new Error('Approved allocations exceed inventory.')
  quantity(total(needs))

  // Preserve useful allocations first. Fill remaining gaps in stable registry order.
  let unused = supply - total(rows.map(row => row.proposed))
  for (const row of rows) {
    const add = Math.min(unused, Math.max(0, row.target - row.proposed))
    unused -= add
    row.proposed += add
    row.delta = row.proposed - row.current
    row.shortfall = Math.max(0, row.target - row.proposed)
    row.reassignable = row.current - row.locked
  }
  return { rows, committed, unused, shortfall: total(rows.map(row => row.shortfall)) }
}

export function revise(plan, needs) {
  return allocate(plan, needs).rows.map(row => row.proposed)
}

export function recommend(plan, reports, now) {
  if (!Number.isSafeInteger(now)) throw new Error('A valid review time is required.')
  if (plan.needs.length !== sites.length) throw new Error('Missing planning demand.')
  sites.forEach((_, i) => quantity(plan.needs[i]))
  const byId = new Map(reports.map(report => [report.locationId, report]))
  if (reports.length !== sites.length || sites.some(site => !byId.has(site.id))) {
    throw new Error('Expected one observation per distribution site.')
  }
  const evidence = sites.map(({ id }) => {
    const report = byId.get(id)
    const { requiresConfirmation, stale } = assess(report, now)
    return { ...report, requiresConfirmation, stale }
  })
  const needs = evidence.map((item, i) => item.requiresConfirmation ? plan.needs[i] : item.unmet)
  const result = allocate(plan.approved, needs)
  const changed = plan.drift || result.rows.some((row, i) => row.delta || needs[i] !== plan.needs[i])
  return { ...result, evidence, needs, version: plan.version, changed }
}

export function decide(plan, draft, reports, now, action) {
  if (action === 'reject') return plan
  if (action !== 'approve') throw new Error('Unknown review action.')
  const current = recommend(plan, reports, now)
  if (JSON.stringify(current) !== JSON.stringify(draft)) {
    throw new Error('The proposal or evidence changed. Request a new recommendation.')
  }
  if (!current.changed) throw new Error('There are no changes to approve.')
  return {
    approved: current.rows.map(row => row.proposed),
    needs: current.needs, version: plan.version + 1, drift: false,
  }
}
