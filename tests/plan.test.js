import test from 'node:test'
import assert from 'node:assert/strict'
import { allocate, decide, initialPlanning, recommend, revise, sites, total } from '../src/plan.js'
import { initialReports, stationUpdate } from '../src/reports.js'

const now = Date.UTC(2026, 11, 17, 12)
const reports = initialReports(now)
const { approved } = initialPlanning
const amounts = draft => draft.rows.map(row => row.proposed)

test('inventory is conserved and commitments survive across demand combinations', () => {
  for (const a of [0, 5, 10, 35, 50, 150]) {
    for (const b of [0, 10, 40, 100]) {
      for (const c of [0, 30, 40, 75]) {
        const result = allocate(approved, [a, b, c])
        assert.equal(total(amounts(result)) + result.unused, 100)
        assert.ok(result.unused >= 0)
        for (const row of result.rows) {
          assert.ok(Number.isSafeInteger(row.proposed))
          assert.ok(row.proposed >= row.locked)
          assert.equal(row.shortfall, Math.max(0, row.target - row.proposed))
        }
      }
    }
  }
})

test('zero demand releases only stock outside custody', () => {
  const result = allocate(approved, [0, 0, 0])
  assert.deepEqual(amounts(result), [10, 0, 0])
  assert.equal(result.unused, 90)
  assert.equal(result.shortfall, 0)
  assert.equal(result.rows[0].reassignable, 30)
  assert.deepEqual(revise(approved, [3, 40, 40]), [10, 40, 40])
})

test('delivered stock is spent separately from pickups and remaining need', () => {
  const locations = [{ id: 'test', picked: 3, delivered: 4 }]
  assert.equal(allocate([10], [0], 10, locations).committed, 7)
  assert.deepEqual(amounts(allocate([10], [0], 10, locations)), [7])
  assert.equal(allocate([10], [8], 10, locations).shortfall, 2)
})

test('short supply preserves needed assignments and shows each gap', () => {
  const result = recommend(initialPlanning, reports, now)
  assert.deepEqual(amounts(result), approved)
  assert.deepEqual(result.rows.map(r => r.shortfall), [10, 10, 10])
  assert.equal(result.shortfall, 30)
  assert.equal(result.changed, false)
})

test('competing gaps use registry order regardless of report order', () => {
  const input = reports.map((item, i) => i ? item : { ...item, unmet: 25 })
  const first = recommend(initialPlanning, input, now)
  assert.deepEqual(amounts(first), [25, 40, 35])
  assert.equal(first.shortfall, 5)
  assert.deepEqual(recommend(initialPlanning, input, now), first)
  assert.deepEqual(recommend(initialPlanning, [...input].reverse(), now), first)
})

test('unverified and stale evidence retain planning demand until confirmed', () => {
  const input = reports.map(item => ({ ...item, unmet: 20 }))
  const draft = recommend(initialPlanning, input, now)
  assert.deepEqual(draft.evidence.map(item => item.requiresConfirmation), [false, true, true])
  assert.deepEqual(draft.needs, [20, 40, 40])
  const fresh = input.map(item => ({ ...item, verified: true, observedAt: now }))
  const revised = recommend(initialPlanning, fresh, now)
  assert.deepEqual(amounts(revised), [20, 20, 20])
  assert.equal(revised.unused, 40)
  assert.deepEqual(initialPlanning.needs, [50, 40, 40])
  assert.deepEqual(decide(initialPlanning, revised, fresh, now, 'approve').needs, [20, 20, 20])
})

test('Plan-Drift Guard retains v1 on rejection and approves v2 only on review', () => {
  const { updated, observations } = stationUpdate(initialPlanning, reports, now)
  assert.equal(updated.drift, true)
  assert.deepEqual(updated.approved, [40, 30, 30])
  const draft = recommend(updated, observations, now)
  assert.deepEqual(amounts(draft), [20, 40, 40])
  assert.equal(draft.rows[0].locked, 10)
  assert.deepEqual(draft.rows.map(row => row.delta), [-20, 10, 10])
  const rejected = decide(updated, draft, observations, now, 'reject')
  assert.equal(rejected, updated)
  const retry = recommend(rejected, observations, now)
  const accepted = decide(rejected, retry, observations, now, 'approve')
  assert.deepEqual(accepted, { version: 2, approved: [20, 40, 40], needs: [20, 40, 40], drift: false })
  assert.equal(recommend(accepted, observations, now).changed, false)
  assert.throws(() => decide(accepted, retry, observations, now, 'approve'), /changed/)
})

test('approval rejects expired, altered and impossible drafts', () => {
  const input = reports.map((item, i) => i ? item : { ...item, unmet: 20 })
  const draft = recommend(initialPlanning, input, now)
  assert.throws(() => decide(initialPlanning, draft, input, now + 86400000, 'approve'), /changed/)
  draft.rows[0].proposed = 0
  assert.throws(() => decide(initialPlanning, draft, input, now, 'approve'), /changed/)
  assert.deepEqual(approved, [40, 30, 30])
})

test('inconsistent custody, inventory, quantities or IDs fail explicitly', () => {
  assert.throws(() => allocate(approved, [0, 0, 0], 9), /commitments exceed/)
  assert.throws(() => allocate([9, 30, 30], [20, 40, 40]), /below physical/)
  assert.throws(() => allocate([41, 30, 30], [20, 40, 40]), /exceed inventory/)
  for (const bad of [-1, 1.5, NaN, Infinity, '1']) {
    assert.throws(() => allocate(approved, [bad, 40, 40]), /whole numbers/)
    assert.throws(() => allocate(approved, [20, 40, 40], bad), /whole numbers/)
    assert.throws(() => allocate([10], [20], 10, [{ ...sites[0], picked: bad }]), /whole numbers/)
  }
  assert.throws(() => recommend(initialPlanning, [reports[0], reports[0], reports[2]], now), /one observation/)
})
