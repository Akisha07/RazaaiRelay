import { Buffer } from 'node:buffer'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLLECTION_POINTS,
  PUBLIC_LISTING_REFERENCES,
  RELIEF_SITES,
} from '../src/geography.js'
import {
  HOUR_MS,
  computeStockLedger,
  createInitialDemoState,
  demoPointLedgerCounts,
  exactMatchOptionsForSite,
  getFreshness,
  latestObservationForSite,
  moveSiteRank,
  observationHistoryForSite,
  rankSitesForCity,
  receiveStockLot,
  submitObservationSnapshot,
  suppliesForSite,
  upsertSiteRequest,
  validateObservationDraft,
  verifyObservationSnapshot,
} from '../src/reliefDomain.js'
import { sessionIdentity, tokenDisplayName } from '../src/pickupClient.js'

test('Phase 1 geography exposes 2-decimal approx coords, retired Maple/Cedar, and non-participant listings', () => {
  for (const place of [...RELIEF_SITES, ...COLLECTION_POINTS]) {
    assert.match(place.displayName, /fictional/i)
    assert.doesNotMatch(place.displayName, /Maple|Cedar|Jaipur|Lucknow/i)
    assert.equal(place.approxLatitude, Math.round(place.latitude * 100) / 100)
    assert.equal(place.approxLongitude, Math.round(place.longitude * 100) / 100)
  }
  assert.ok(PUBLIC_LISTING_REFERENCES.every(ref => /Public listing, not a participant/i.test(ref.statusNote)))
})

test('freshness buckets stay separate from verification and support editable thresholds', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  assert.equal(getFreshness(now - 3 * HOUR_MS, now).bucket, 'Fresh')
  assert.equal(getFreshness(now - 12 * HOUR_MS, now).bucket, 'Ageing')
  assert.equal(getFreshness(now - 24 * HOUR_MS, now).bucket, 'Ageing')
  assert.equal(getFreshness(now - 25 * HOUR_MS, now).bucket, 'Stale')

  // Lower fresh threshold to 2 hours makes 3h observation Ageing without changing verification
  assert.equal(getFreshness(now - 3 * HOUR_MS, now, { freshHours: 2, ageingHours: 6 }).bucket, 'Ageing')
})

test('observations append immutable snapshots and validate age-band totals', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  const state = createInitialDemoState(now)
  const badDraft = {
    peopleLacking: 10,
    exposure: 'Outdoors',
    ageBands: { band0to5: 2, band6to17: 2, band18to59: 2, band60plus: 2, notRecorded: 0, unknown: false },
  }
  assert.match(validateObservationDraft(badDraft), /sum to 8.*must equal 10/i)

  const unknownDraft = { ...badDraft, ageBands: { ...badDraft.ageBands, unknown: true }, notes: 'Headcount only' }
  assert.equal(validateObservationDraft(unknownDraft), null)

  const beforeLatest = latestObservationForSite(state.observations, 'delhi-chandni-chowk')
  const updated = submitObservationSnapshot(state, 'delhi-chandni-chowk', unknownDraft, 'Asha', now + 1000)
  const history = observationHistoryForSite(updated.observations, 'delhi-chandni-chowk')

  assert.equal(history.length, 3)
  assert.equal(history[0].verification, 'Unverified')
  assert.equal(history[0].peopleLacking, 10)
  assert.equal(history.find(o => o.id === beforeLatest.id).verification, 'Superseded')

  const verified = verifyObservationSnapshot(updated, 'delhi-chandni-chowk', history[0].id, 'Rohan', now + 2000)
  const latestAfterVerify = latestObservationForSite(verified.observations, 'delhi-chandni-chowk')
  assert.equal(latestAfterVerify.verification, 'Verified')
  assert.equal(latestAfterVerify.verifiedBy, 'Rohan')
})

test('rankSitesForCity applies 4 explicit tiers and supports manual reordering', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  const state = createInitialDemoState(now)
  const forecasts = [
    { id: 'delhi', available: true, hourlySeries: { time: ['2026-12-18T22:00'], temperature_2m: [8.5] } },
  ]
  const { rows } = rankSitesForCity(state, 'delhi', forecasts, now)
  // Chandni Chowk is Verified+Fresh+Outdoors -> Tier 1 winner
  assert.equal(rows[0].site.id, 'delhi-chandni-chowk')
  // Sarita Vihar has Outdoors (Tier 2 = 3) while Kashmere Gate is Partially sheltered (Tier 2 = 2); both below Tier 1
  assert.equal(rows[1].site.id, 'delhi-sarita-vihar')
  assert.equal(rows[2].site.id, 'delhi-kashmere-gate')

  const moved = moveSiteRank(state, 'delhi', 'delhi-kashmere-gate', -1, forecasts, now)
  const custom = rankSitesForCity(moved, 'delhi', forecasts, now)
  assert.equal(custom.isManualOrder, true)
  assert.equal(custom.rows[1].site.id, 'delhi-kashmere-gate')
})

test('four-state stock ledger balances cleanly and supplies filter strictly by same city', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  const state = createInitialDemoState(now)
  const ledger = computeStockLedger(state, 'all')
  assert.equal(ledger.free + ledger.reserved + ledger.withVolunteers + ledger.delivered, ledger.totalReceived)
  assert.ok(ledger.totalReceived > 0)

  const received = receiveStockLot(state, { pointId: 'delhi-okhla-collection-hub', blankets: 15, note: 'Extra bale' }, 'Rohan', now + 500)
  const nextLedger = computeStockLedger(received, 'all')
  assert.equal(nextLedger.free, ledger.free + 15)
  assert.equal(nextLedger.totalReceived, ledger.totalReceived + 15)

  const delhiSupplies = suppliesForSite('delhi-chandni-chowk', state.stockLots)
  assert.ok(delhiSupplies.every(s => s.point.cityId === 'delhi'))
  assert.equal(delhiSupplies[0].isClosest, true)

  const exact18 = exactMatchOptionsForSite(18, state.stockLots, 'delhi-chandni-chowk')
  assert.equal(exact18.exact.length, 1)
  assert.equal(exact18.exact[0].total, 18)

  const updatedState = upsertSiteRequest(state, 'delhi-sarita-vihar', { needed: 26, deliverBy: 'Tonight' }, 'Rohan', now + 600)
  assert.equal(updatedState.requests.find(r => r.siteId === 'delhi-sarita-vihar').needed, 26)
})

test('demo ledger keeps Claimed pickups in Reserved until physical Collection without double counting', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0)
  const state = createInitialDemoState(now)
  const allLedger = computeStockLedger(state, 'all')

  // Initial seed: 36 free, 20 reserved (6 Unclaimed + 6 Claimed in Delhi, 8 Unclaimed in Mumbai),
  // 10 with volunteers (Collected in Mumbai), 8 delivered = 74 total received
  assert.equal(allLedger.free, 36)
  assert.equal(allLedger.reserved, 20)
  assert.equal(allLedger.withVolunteers, 10)
  assert.equal(allLedger.delivered, 8)
  assert.equal(allLedger.free + allLedger.reserved + allLedger.withVolunteers + allLedger.delivered, 74)
  assert.equal(allLedger.totalReceived, 74)

  const okhla = demoPointLedgerCounts(state, 'delhi-okhla-collection-hub')
  assert.deepEqual(
    { free: okhla.free, reserved: okhla.reserved, withVolunteers: okhla.withVolunteers, delivered: okhla.delivered, total: okhla.total },
    { free: 12, reserved: 12, withVolunteers: 0, delivered: 0, total: 24 },
  )

  // Moving claimed pk-dl-kg-2 (6 blankets) to Collected shifts it cleanly from Reserved -> With volunteers
  const collectedState = structuredClone(state)
  collectedState.pickups.find(pk => pk.id === 'pk-dl-kg-2').status = 'Collected'
  const collectedLedger = computeStockLedger(collectedState, 'all')
  assert.equal(collectedLedger.free, 36)
  assert.equal(collectedLedger.reserved, 14)
  assert.equal(collectedLedger.withVolunteers, 16)
  assert.equal(collectedLedger.delivered, 8)
  assert.equal(collectedLedger.free + collectedLedger.reserved + collectedLedger.withVolunteers + collectedLedger.delivered, 74)
  assert.equal(collectedLedger.totalReceived, 74)
})

test('tokenDisplayName decodes JWT payload username safely without exposing secrets', () => {
  const payload = btoa(JSON.stringify({ username: 'coordinator-demo', sub: '123' }))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  assert.equal(tokenDisplayName(`hdr.${payload}.sig`), 'coordinator-demo')
  assert.equal(tokenDisplayName('bad-token'), null)
})

test('profile uses only available display claims, including UTF-8, without exposing the token', () => {
  const token = claims => 'a.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.b'
  assert.deepEqual(sessionIdentity(token({username:'staff',name:'किरण',email:'a@example.org',private:'omit'})),
    {account:'staff',name:'किरण',email:'a@example.org'})
  assert.deepEqual(sessionIdentity(token({sub:'id'})), {account:'id',name:null,email:null})
  assert.equal(sessionIdentity('bad'),null)
})
