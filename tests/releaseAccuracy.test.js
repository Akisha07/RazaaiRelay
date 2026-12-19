import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildFieldWriteFeedback } from '../src/operations.js'
import { createInitialDemoState, computeStockLedger, rankSitesForCity } from '../src/reliefDomain.js'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('an observation without an open request never becomes blanket demand', () => {
  const state = createInitialDemoState()
  const siteId = 'mumbai-kurla'
  for (const requests of [[], [{siteId, needed: 100, status: 'Closed'}]]) {
    const { rows } = rankSitesForCity({ ...state, requests }, 'mumbai')
    const row = rows.find(r => r.site.id === siteId)
    assert.ok(row.latestObs.peopleLacking > 0)
    assert.deepEqual([row.needCount, row.couldCover, row.unmet], [0, 0, 0])
  }
})

test('offline Kurla handoff preserves the original pickup, actor, event and ledger totals', () => {
  const state = createInitialDemoState()
  const ledger = computeStockLedger(state)
  const pickup = ledger.details.delivered.find(p => p.id === 'pk-mh-ku-2')
  assert.equal(pickup.status, 'Volunteer-reported handoff')
  assert.equal(pickup.blankets, 8)
  const event = state.events.find(e => e.id === 'ev-6')
  assert.equal(event.actor, pickup.volunteerName)
  assert.match(event.text, /Volunteer-reported handoff/)
  pickup.status = 'Receipt confirmed'
  const legacy = computeStockLedger(state)
  assert.equal(legacy.delivered, ledger.delivered)
  assert.equal(legacy.totalReceived, ledger.totalReceived)
})

test('successful revise and keep writes warn on partial, stale or missing refresh without inviting a retry', () => {
  for (const action of ['revise', 'keep']) {
    const body = { action, requestId: 'r', siteId: 's', clientRequestId: 'original', requestedQuantity: 4 }
    const base = { requestsOk: true, requests: [{siteId:'s', requestId:'r', requestedQuantity:4}] }
    for (const failure of [{ stale:true }, { requestsOk:false }, { fieldOk:false }, { missionsOk:false }, {requests:[]}]) {
      const result = buildFieldWriteFeedback({body, before:10, synced:{ ...base, ...failure }, successText:'Plan a mission'})
      assert.ok(result.ok && result.persisted)
      assert.equal(result.clientRequestId, 'original')
      assert.equal(result.refreshOk, false)
      assert.match(result.message, /Refresh records.*Do not submit again/)
      assert.doesNotMatch(result.message, /Plan a mission/)
      if (!result.requestsOk) assert.equal(result.after, null)
    }
  }
})

test('workspace copy describes actual notification, preference, custody and count semantics', () => {
  const pickups = read('src/Pickups.jsx')
  assert.doesNotMatch(pickups, /coordinator has been alerted/i)
  for (const action of ['Release', 'Issue']) assert.ok(pickups.includes(action + ' recorded in the shared workspace'))
  const sites = read('src/SitesView.jsx')
  assert.match(sites, /hidden only in Featured demo sites/)
  assert.match(sites, /showingAll && 'All sites includes them/)
  assert.match(sites, /awsRequest.outstandingQuantity\} blankets awaiting handoff/)
  assert.doesNotMatch(sites + read('src/SiteDetailView.jsx'), /Field update:.*\(was/)
  assert.match(read('src/Missions.jsx'), /Bags · .*claimed at hubs/)
  assert.doesNotMatch(read('src/SuppliesView.jsx'), /receiverName/)
  assert.match(read('src/FieldPanel.jsx'), /feedback.refreshOk && feedback.requestsOk/)
})
