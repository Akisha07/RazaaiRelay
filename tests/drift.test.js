import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustment, drift } from '../src/drift.js'
import { getFreshness, HOUR_MS } from '../src/reliefDomain.js'

const request = { siteId: 'delhi-kashmere-gate', cityId: 'delhi', requestId: 'a', activeCoverageQuantity: 10,
  requestedQuantity: 10, outstandingQuantity: 10, deliveredQuantity: 0 }
const other = { siteId: 'delhi-sarita-vihar', cityId: 'delhi', uncoveredQuantity: 6 }
const bag = blankets => ({ cityId: 'delhi', taskId: String(blankets), blankets, state: 'AVAILABLE', missionState: 'APPROVED' })
const mission = (missionId, tasks) => ({ missionId, requestId: 'a', state: 'APPROVED', tasks })

test('drift uses outstanding count, separately showing excess active coverage and evidence age', () => {
  const report = { peopleLacking: 4, verification: 'Verified', reportedAt: 0 }
  assert.deepEqual(drift(request, report), { difference: 6, target: 4, surplus: 6 })
  assert.equal(drift(request, null), null)
  assert.equal(drift(request, { peopleLacking: 10 }), null)
  assert.equal(drift({ ...request, deliveredQuantity: 1, outstandingQuantity: 9 }, report).target, 5)
  assert.equal(getFreshness(report.reportedAt, HOUR_MS * 25).bucket, 'Stale')
  assert.equal(report.verification, 'Verified')
})

test('whole mission release reserves four in the proposal before suggesting six elsewhere', () => {
  const data = { missions: [mission('both', [bag(6), bag(4)])], options: [{ ...bag(8), missionState: null }] }
  const plan = adjustment(request, data, 4, [request, other])
  assert.equal(plan.free, 8)
  assert.equal(plan.reserved, 10)
  assert.equal(plan.after, 0)
  assert.equal(plan.rebook.total, 4)
  assert.equal(plan.options[0].siteId, other.siteId)
  assert.equal(plan.options[0].total, 6)
  assert.deepEqual(plan.ids, ['both'])
  assert.equal(request.activeCoverageQuantity, 10)
})

test('claimed stock stays reserved, collected stock leaves the hub and siblings stay protected', () => {
  for (const state of ['CLAIMED', 'PICKED_UP']) {
    const locked = { ...bag(4), state }
    const blocked = adjustment(request, { missions: [mission('both', [bag(6), locked])] }, 4, [])
    assert.match(blocked.error, /Locked/)
    assert.equal(blocked.reserved, state === 'CLAIMED' ? 10 : 6)
    assert.equal(blocked.collected, state === 'PICKED_UP' ? 4 : 0)
    const safe = adjustment(request, { missions: [mission('one', [bag(6)]), mission('two', [locked])] }, 4, [])
    assert.deepEqual(safe.ids, ['one'])
    assert.equal(safe.after, 4)
  }
})
