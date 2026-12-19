import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { adjustment, compareFieldAndRequest, drift } from '../src/drift.js'
import { siteCoverage } from '../src/coverage.js'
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

test('critical accounting example separates verified people count from blanket request and mission coverage', () => {
  const req36 = {
    siteId: 'delhi-kashmere-gate',
    cityId: 'delhi',
    requestId: 'req-36',
    requestedQuantity: 36,
    activeCoverageQuantity: 10,
    deliveredQuantity: 0,
    outstandingQuantity: 36,
    uncoveredQuantity: 26,
  }
  const verified10 = { id: 'obs-10', peopleLacking: 10, verification: 'Verified', reportedAt: 1000 }
  const missions = [{ missionId: 'm1', requestId: 'req-36', siteId: 'delhi-kashmere-gate', state: 'APPROVED', tasks: [bag(6), bag(4)] }]

  const cov = siteCoverage(req36, missions)
  assert.deepEqual(cov, { reserved: 10, transit: 0, committed: 10, delivered: 0, outstanding: 36, unallocated: 26 })

  const cmp = compareFieldAndRequest(req36, [verified10])
  assert.equal(cmp.fieldPeople, 10)
  assert.equal(cmp.requestedBlankets, 36)
  assert.equal(cmp.requestDiff, -26)
  assert.match(cmp.summary, /10 people.*36 blankets/i)
  assert.match(cmp.summary, /tracked separately/i)
})

test('reducing request below reported handoffs is blocked with a clear explanation', () => {
  const deliveredReq = {
    siteId: 'delhi-kashmere-gate',
    cityId: 'delhi',
    requestId: 'req-del',
    requestedQuantity: 20,
    activeCoverageQuantity: 4,
    deliveredQuantity: 12,
    outstandingQuantity: 8,
    uncoveredQuantity: 4,
  }
  const blocked = adjustment(deliveredReq, { missions: [{ missionId: 'm1', requestId: 'req-del', siteId: 'delhi-kashmere-gate', state: 'APPROVED', tasks: [bag(4)] }], options: [] }, 10, [])
  assert.match(blocked.error, /12 blankets already reported handed off/)
  assert.match(blocked.error, /distribution history cannot be silently changed/)
})

test('Update blanket request panel keeps plain language, server confirmation and optional details', () => {
  const panel = readFileSync(new URL('../src/FieldPanel.jsx', import.meta.url), 'utf8')
  const detail = readFileSync(new URL('../src/SiteDetailView.jsx', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  for (const text of [
    '4. Update blanket request',
    'Saved on server:',
    'Plan a mission',
    'Retry same update',
    'Package accounting and mission details (optional)',
    '!plan.error && plan.options?.length',
    'if (!hasUnresolvedFeedback) onClearFeedback?.()',
  ]) assert.ok(panel.includes(text), text)
  assert.ok(detail.includes('RevisionFeedbackBanner'))
  assert.ok(app.includes("const handlesOwnRefresh = ['revise', 'keep'].includes(body.action)"))
  assert.ok(app.includes('if (generation !== fieldGeneration.current)'))
  for (const badTarget of [NaN, -1, 100001]) {
    const invalid = adjustment({ ...request, activeCoverageQuantity: 0 }, { missions: [], options: [] }, badTarget, [])
    assert.match(invalid.error, /whole number from 0 to 100,000/)
    assert.equal(invalid.options, undefined)
  }
})
