import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { buildLinkedMissionPayload, eligibleBundles, validateLinkedMissionSelection } from '../src/operations.js'
import { buildMumbaiConfigPlan, parseArgs, provisionMumbaiConfig } from '../scripts/configure-mumbai-demo.mjs'
import { tables } from '../scripts/demo-data.mjs'
import { adjustment, bagCode } from '../src/drift.js'
import { mergeConfiguredPlaces, getReliefSite, mapsUrl, CITY_WEATHER_LOCATIONS } from '../src/geography.js'
import { forecastForPlace, overnightMinimumForPlace } from '../src/forecast.js'
import { buildWeatherUrl, parseWeatherResponse } from '../src/weather.js'

const redirect = 'https://prod.d1p4zfaxkbdasf.amplifyapp.com/'
const login = 'https://example.auth.ap-southeast-2.amazoncognito.com'
const env = {
  VITE_PICKUP_API: 'https://example.execute-api.ap-southeast-2.amazonaws.com',
  VITE_PICKUP_CLIENT: 'exampleclientid',
  VITE_PICKUP_LOGIN: login,
  VITE_PICKUP_REDIRECT: redirect,
}

const source = readFileSync(new URL('../src/pickupClient.js', import.meta.url), 'utf8')
  .replaceAll('import.meta.env', '(' + JSON.stringify(env) + ')')
let loadSeq = 0
function loadClient() {
  return import('data:text/javascript,' + encodeURIComponent(source) + '#qr-' + ++loadSeq)
}

test('Mumbai preflight rejects ambiguous commands, unusable slugs and historical bag aliases', () => {
  const inputs = { hubName: 'Sample Gate', hubLat: 19.05, hubLon: 72.82, siteName: 'Sample Square', siteLat: 19.04, siteLon: 72.84 }
  assert.throws(() => parseArgs(['--dry-run', '--apply-approved', 'example']), /cannot be combined/)
  assert.throws(() => parseArgs(['--request-qty', '--dry-run']), /Missing value/)
  assert.throws(() => buildMumbaiConfigPlan({ ...inputs, siteName: 'A!' }), /distinct destination/)
  assert.throws(() => buildMumbaiConfigPlan({ ...inputs, bagCode: 'M6K' }), /historical bag/)
})

test('bundle action navigation retains identity across reload without prefilling the mission code', async t => {
  const location = new URL(redirect + '#bundle=demo26-bag-M6F')
  let target, tab
  globalThis.window = { location, requestAnimationFrame: callback => callback() }
  globalThis.document = { getElementById: id => ({ scrollIntoView: () => { target = id } }) }
  t.after(() => { delete globalThis.window; delete globalThis.document })
  const client = await loadClient()
  for (const state of ['PICKED_UP', 'DELIVERED']) {
    client.openBundleActions({ state, labelCode: 'ABCD1234' }, value => { tab = value })
    assert.equal(tab, state === 'DELIVERED' ? 'History' : 'Tasks')
    assert.equal(target, 'bag=ABCD1234')
    const reloaded = await loadClient()
    assert.equal(reloaded.scannedBundle(), 'demo26-bag-M6F')
    assert.equal(reloaded.scannedLabel(), '')
  }
})

test('Build A: permanent #bundle= QR survives Cognito PKCE signIn and rejects malformed fragments', async t => {
  const storage = new Map()
  const location = new URL(redirect)
  location.hash = '#bundle=demo26-bag-D4B'
  let authTarget
  location.assign = url => { authTarget = new URL(url) }
  globalThis.window = {
    location,
    history: { replaceState: (_, __, path) => { location.href = new URL(path, redirect) } },
  }
  globalThis.sessionStorage = {
    setItem: (k, v) => storage.set(k, v),
    getItem: k => storage.get(k),
    removeItem: k => storage.delete(k),
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.sessionStorage
  })

  const client = await loadClient()
  assert.equal(client.scannedBundle(), 'demo26-bag-D4B')
  await client.signIn()
  const state = authTarget.searchParams.get('state')
  assert.ok(state)

  location.hash = ''
  location.search = new URLSearchParams({ code: 'auth-code-1', state })
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ access_token: 'access.token.demo' }),
  }))

  const token = await client.finishLogin()
  assert.equal(token, 'access.token.demo')
  assert.equal(location.hash, '#bundle=demo26-bag-D4B')
  assert.equal(client.scannedBundle(), 'demo26-bag-D4B')

  location.hash = '#bundle=bad&deliver=true'
  assert.equal(client.scannedBundle(), '')
})

test('Acceptance 1-9: verified drift reallocation, protected custody, persistent QR destination update, volunteer claims, handoff, and historical preservation', async () => {
  const f = await createDemoFixture()

  // Step 1: Package D4B starts assigned to Site A (Kashmere Gate, Delhi)
  const initialPickups = await f.send('GET /pickups', undefined, undefined, 'delhi-vol-a')
  const bagInitial = initialPickups.pickups.find(p => p.bundleId === 'demo26-bag-D4B')
  const d6aInitial = initialPickups.pickups.find(p => p.bundleId === 'demo26-bag-D6A')
  assert.equal(bagInitial.destination, 'Kashmere Gate, Delhi')
  assert.equal(bagInitial.state, 'AVAILABLE')
  const siteALabelCode = bagInitial.labelCode
  assert.match(siteALabelCode, /^[A-F0-9]{8}$/)

  // Verify custody protection (Acceptance 4): claiming D6A blocks cancelling `initial`!
  await f.send('POST /pickups/{taskId}/claim', { assignmentId: d6aInitial.assignmentId }, { taskId: 'demo26-pick-D6A' }, 'delhi-vol-locked')
  const blockedCancel = await f.call('POST /missions/{missionId}/cancel', undefined, { missionId: f.initial }, 'coordinator')
  assert.equal(blockedCancel.statusCode, 409)
  assert.match(JSON.parse(blockedCancel.body).message, /claimed or collected/i)

  // Verify Explainable Reallocation logic (Build B) reports D6A as locked/protected
  const lockedSnapshot = await f.send('GET /missions')
  const kgReq = await f.request('delhi-kashmere-gate')
  const allReqs = (await f.send('GET /requests')).requests
  const lockedPlan = adjustment(kgReq, lockedSnapshot, 4, allReqs)
  assert.ok(lockedPlan.error)
  assert.equal(lockedPlan.claimed, 6)

  // Release uncollected D6A safely back to mission AVAILABLE so the clean mission can cancel
  const lockedBags = (await f.send('GET /pickups', undefined, undefined, 'delhi-vol-locked')).pickups
  const d6aClaimed = lockedBags.find(p => p.bundleId === 'demo26-bag-D6A')
  await f.send('POST /pickups/{taskId}/release', {
    assignmentId: d6aClaimed.assignmentId,
    claimId: d6aClaimed.claimId,
    reason: 'UNAVAILABLE',
  }, { taskId: 'demo26-pick-D6A' }, 'delhi-vol-locked')

  // Step 2: Verified field evidence reduces Site A's need (10 -> 4)
  await f.send('POST /field', {
    action: 'observe',
    siteId: 'delhi-kashmere-gate',
    clientRequestId: 'obs-kg-4',
    peopleLacking: 4,
    exposure: 'Outdoors',
    ageBands: { unknown: true },
    notes: 'Re-counted on morning round.',
  })
  const fieldAfterObs = await f.send('GET /field', undefined, undefined, 'coordinator')
  const latestKgObs = fieldAfterObs.observations.find(o => o.siteId === 'delhi-kashmere-gate')
  assert.equal(latestKgObs.peopleLacking, 4)
  await f.send('POST /field', {
    action: 'verify',
    siteId: 'delhi-kashmere-gate',
    clientRequestId: 'verify-kg-4',
    observationId: latestKgObs.id,
  })

  // Plan-Drift Guard proposes cancelling `initial` cleanly and freeing D6A + D4B
  const afterReleaseSnapshot = await f.send('GET /missions')
  const unlockedPlan = adjustment(await f.request('delhi-kashmere-gate'), afterReleaseSnapshot, 4, (await f.send('GET /requests')).requests)
  assert.equal(unlockedPlan.error, undefined)
  assert.deepEqual(unlockedPlan.ids, [f.initial])
  assert.equal(unlockedPlan.rebook.total, 4)

  // Step 3: Cancel Site A's excess mission via revision + assign eligible D4B (4 blankets) to Site B (Sarita Vihar)
  const reviseRes = await f.send('POST /field', {
    action: 'revise',
    siteId: 'delhi-kashmere-gate',
    clientRequestId: 'revise-kg-4',
    requestId: kgReq.requestId,
    expectedRequestVersion: kgReq.version,
    observationId: latestKgObs.id,
    requestedQuantity: 4,
    cancelMissionIds: [f.initial],
  })
  assert.equal(reviseRes.replay, false)
  assert.equal((await f.request('delhi-kashmere-gate')).requestedQuantity, 4)

  const saritaReq = await f.request('delhi-sarita-vihar')
  const saritaMission = await f.open({
    siteId: 'delhi-sarita-vihar',
    requestId: saritaReq.requestId,
    expectedRequestVersion: saritaReq.version,
    taskIds: ['demo26-pick-D4B'],
  })
  assert.ok(saritaMission)

  // Step 5 & 6: Opening the SAME physical bundle ID (#bundle=demo26-bag-D4B) shows Site B & previous Site A,
  // and Coordinator GET /missions exposes the updated active 8-char verification code
  const postReassignPickups = await f.send('GET /pickups', undefined, undefined, 'delhi-vol-a')
  const bagUpdated = postReassignPickups.pickups.find(p => p.bundleId === 'demo26-bag-D4B')
  assert.equal(bagUpdated.bundleId, 'demo26-bag-D4B')
  assert.equal(bagUpdated.blankets, 4)
  assert.equal(bagUpdated.destination, 'Sarita Vihar, Delhi')
  assert.equal(bagUpdated.previousDestination, 'Kashmere Gate, Delhi')
  assert.notEqual(bagUpdated.labelCode, siteALabelCode)
  const postReassignMissions = await f.send('GET /missions')
  const updatedMissionTask = postReassignMissions.missions
    .find(m => m.missionId === saritaMission)
    .tasks.find(t => t.bundleId === 'demo26-bag-D4B')
  assert.equal(updatedMissionTask.labelCode, bagUpdated.labelCode)

  // Step 7: First volunteer claims; second volunteer gets 409 & sees no ownership/destination leak
  const claimA = await f.send('POST /pickups/{taskId}/claim', {
    assignmentId: bagUpdated.assignmentId,
  }, { taskId: 'demo26-pick-D4B' }, 'delhi-vol-a')
  assert.equal(claimA.state, 'CLAIMED')

  const claimB = await f.call('POST /pickups/{taskId}/claim', JSON.stringify({
    assignmentId: bagUpdated.assignmentId,
  }), { taskId: 'demo26-pick-D4B' }, 'delhi-vol-b')
  assert.equal(claimB.statusCode, 409)

  const volBView = await f.send('GET /pickups', undefined, undefined, 'delhi-vol-b')
  const d4bForVolB = volBView.pickups.find(p => p.bundleId === 'demo26-bag-D4B')
  assert.equal(d4bForVolB.mine, false)
  assert.equal(d4bForVolB.state, 'CLAIMED')
  assert.equal(d4bForVolB.destination, null)
  assert.equal(d4bForVolB.previousDestination, undefined)
  assert.ok(!JSON.stringify(volBView).includes('delhi-vol-a'))

  // Step 8: Collect, verify old label code fails, arrive & deliver with updated Site B code succeed
  await f.send('POST /pickups/{taskId}/complete', {
    bundleId: bagUpdated.bundleId, collectionMethod: 'QR_SCANNED', missionId: bagUpdated.missionId,
    assignmentId: bagUpdated.assignmentId,
    claimId: claimA.claimId,
  }, { taskId: 'demo26-pick-D4B' }, 'delhi-vol-a')

  const wrongCodeDeliver = await f.call('POST /pickups/{taskId}/deliver', JSON.stringify({
    assignmentId: bagUpdated.assignmentId,
    claimId: claimA.claimId,
    labelCode: siteALabelCode,
  }), { taskId: 'demo26-pick-D4B' }, 'delhi-vol-a')
  assert.equal(wrongCodeDeliver.statusCode, 409)

  const arrived = await f.send('POST /pickups/{taskId}/arrive', {
    assignmentId: bagUpdated.assignmentId,
    claimId: claimA.claimId,
    labelCode: bagUpdated.labelCode,
  }, { taskId: 'demo26-pick-D4B' }, 'delhi-vol-a')
  assert.equal(arrived.state, 'PICKED_UP')
  assert.ok(arrived.reportedAt)

  const delivered = await f.send('POST /pickups/{taskId}/deliver', {
    assignmentId: bagUpdated.assignmentId,
    claimId: claimA.claimId,
    labelCode: bagUpdated.labelCode,
  }, { taskId: 'demo26-pick-D4B' }, 'delhi-vol-a')
  assert.equal(delivered.state, 'DELIVERED')

  const saritaAfter = await f.request('delhi-sarita-vihar')
  assert.equal(saritaAfter.deliveredQuantity, 4)
  assert.equal(saritaAfter.activeCoverageQuantity, 0)

  // Step 9: Historical legacy `park` mission, bundle-001..003, and Chandni Chowk stay untouched
  const missionsAfter = await f.send('GET /missions')
  const parkMission = missionsAfter.missions.find(m => m.destination === 'park')
  assert.equal(parkMission.state, 'APPROVED')
  assert.deepEqual(parkMission.tasks.map(t => [t.bundleId, t.state]), [
    ['bundle-001', 'PICKED_UP'],
    ['bundle-002', 'PICKED_UP'],
    ['bundle-003', 'PICKED_UP'],
  ])
  const chandni = await f.request('delhi-chandni-chowk')
  assert.equal(chandni.requestedQuantity, 1)
})

test('Build C: configurable Mumbai field demo validates labels, persists safely, works end-to-end with backend, map/directions, and Open-Meteo', async () => {
  // Reject NGO wording or private apartment addresses
  assert.throws(() => buildMumbaiConfigPlan({
    hubName: 'Helping Hands NGO Hub',
    hubLat: 19.06,
    hubLon: 72.83,
    siteName: 'Mahim Causeway Demo',
    siteLat: 19.04,
    siteLon: 72.84,
  }), /NGO or charity/i)
  assert.throws(() => buildMumbaiConfigPlan({
    hubName: 'Bandra Reclamation Hub',
    hubLat: 19.06,
    hubLon: 72.83,
    siteName: 'Flat 402 Sea View Apartment',
    siteLat: 19.04,
    siteLon: 72.84,
  }), /private street or apartment/i)

  const plan = buildMumbaiConfigPlan({
    hubName: 'Bandra Reclamation Demo Point',
    hubLat: 19.0512,
    hubLon: 72.8254,
    siteName: 'Mahim Causeway Shelter',
    siteLat: 19.0419,
    siteLon: 72.8406,
    blankets: 6,
    bagCode: 'M6F',
    requestQty: 6,
    anchor: '2026-12-18T13:00:00.000Z',
  })

  // Reject collisions with seeded Mumbai hubs, sites, or bags
  assert.throws(() => buildMumbaiConfigPlan({
    hubName: 'Custom Hub', hubLat: 19.05, hubLon: 72.82,
    siteName: 'Worli', siteLat: 19.00, siteLon: 72.81,
  }), /collides with a seeded Mumbai site/i)
  assert.throws(() => buildMumbaiConfigPlan({
    hubName: 'Custom Hub', hubLat: 19.05, hubLon: 72.82,
    siteName: 'Mahim Causeway Shelter', siteLat: 19.04, siteLon: 72.84, bagCode: 'M5C',
  }), /collides with existing seeded regional inventory/i)

  assert.equal(plan.writes.length, 7)
  assert.equal(plan.writes[0].Put.TableName, tables.ReliefTableName)
  assert.equal(plan.writes[1].Put.TableName, tables.TableName)
  assert.equal(plan.config.sites[0].demo, true)
  assert.match(plan.config.sites[0].name, /^DEMO · /)

  const f = await createDemoFixture()
  const outcome = await provisionMumbaiConfig(plan, f.adapter)
  assert.equal(outcome.applied, true)
  // Running again with the same approved manifest is idempotent and never duplicates stock
  const replay = await provisionMumbaiConfig(plan, f.adapter)
  assert.equal(replay.replay, true)

  const customSiteId = plan.config.sites[0].id
  const customBundleId = plan.config.tasks[0].bundleId
  assert.equal(bagCode(customBundleId), 'M6F')

  // Simulate Mumbai demo workflow: assign M6F first to seeded Worli (Site A), verify lower need -> cancel -> reassign to new Site B!
  const worliReq = await f.request('mumbai-worli')
  const worliMission = await f.open({
    siteId: 'mumbai-worli',
    requestId: worliReq.requestId,
    expectedRequestVersion: worliReq.version,
    taskIds: [plan.config.tasks[0].taskId],
  })
  const worliPickup = (await f.send('GET /pickups', undefined, undefined, 'mumbai-vol')).pickups.find(p => p.bundleId === customBundleId)
  assert.equal(worliPickup.destination, 'Worli, Mumbai')
  const worliCode = worliPickup.labelCode

  await f.send('POST /field', {
    action: 'observe',
    siteId: 'mumbai-worli',
    clientRequestId: 'obs-worli-3',
    peopleLacking: 3,
    exposure: 'Partially sheltered',
    ageBands: { unknown: true },
    notes: 'Evening headcount drop at Worli.',
  })
  const worliLatest = (await f.send('GET /field')).observations.find(o => o.siteId === 'mumbai-worli')
  await f.send('POST /field', {
    action: 'verify',
    siteId: 'mumbai-worli',
    clientRequestId: 'verify-worli-3',
    observationId: worliLatest.id,
  })
  const worliReqLatest = await f.request('mumbai-worli')
  await f.send('POST /field', {
    action: 'revise',
    siteId: 'mumbai-worli',
    clientRequestId: 'revise-worli-3',
    requestId: worliReqLatest.requestId,
    expectedRequestVersion: worliReqLatest.version,
    observationId: worliLatest.id,
    requestedQuantity: 3,
    cancelMissionIds: [worliMission],
  })

  // Pre-provisioned request at configured Site B is already present (no duplicate POST needed)
  const customReq = await f.request(customSiteId)
  assert.equal(customReq.requestedQuantity, 6)
  const live = await f.send('GET /missions')
  const choices = eligibleBundles(live.options, 'mumbai')
  const selectedTaskIds = [plan.config.tasks[0].taskId]
  assert.equal(validateLinkedMissionSelection(customReq, choices, selectedTaskIds).valid, true)
  const customField = (await f.send('GET /field')).observations.find(o => o.siteId === customSiteId)
  await f.send('POST /field', {
    action: 'verify',
    siteId: customSiteId,
    clientRequestId: 'verify-custom-site-b',
    observationId: customField.id,
  })
  const missionId = await f.open(buildLinkedMissionPayload({ request: customReq, selectedTaskIds }))
  assert.ok(missionId)

  const pickupsRes = await f.send('GET /pickups', undefined, undefined, 'mumbai-vol')
  const customBag = pickupsRes.pickups.find(p => p.bundleId === customBundleId)
  assert.equal(customBag.destination, 'Mahim Causeway Shelter, Mumbai')
  assert.equal(customBag.previousDestination, 'Worli, Mumbai')
  assert.equal(customBag.blankets, 6)
  assert.notEqual(customBag.labelCode, worliCode)
  assert.equal(pickupsRes.places.sites[0].id, customSiteId)

  // Complete collection -> arrive -> handoff at Site B; reject retired Worli code
  const claimCustom = await f.send('POST /pickups/{taskId}/claim', { assignmentId: customBag.assignmentId }, { taskId: customBag.taskId }, 'mumbai-vol')
  await f.send('POST /pickups/{taskId}/complete', { bundleId: customBag.bundleId, missionId: customBag.missionId, collectionMethod: 'QR_SCANNED', assignmentId: customBag.assignmentId, claimId: claimCustom.claimId }, { taskId: customBag.taskId }, 'mumbai-vol')
  const staleDeliver = await f.call('POST /pickups/{taskId}/deliver', JSON.stringify({
    assignmentId: customBag.assignmentId, claimId: claimCustom.claimId, labelCode: worliCode,
  }), { taskId: customBag.taskId }, 'mumbai-vol')
  assert.equal(staleDeliver.statusCode, 409)
  const report = {
    assignmentId: customBag.assignmentId, claimId: claimCustom.claimId, labelCode: customBag.labelCode,
    missionId: customBag.missionId, method: 'LOCATION_SUPPORTED',
    position: { latitude: 19.0419, longitude: 72.8406, accuracy: 10, timestamp: Date.now() },
  }
  const arrive = body => f.send('POST /pickups/{taskId}/arrive', body, { taskId: customBag.taskId }, 'mumbai-vol')
  await assert.rejects(arrive({ ...report, missionId: worliPickup.missionId }), /409/)
  await assert.rejects(arrive({ ...report, labelCode: worliCode }), /409/)
  assert.equal((await arrive(report)).arrival.distance, 0)
  await f.send('POST /pickups/{taskId}/deliver', {
    assignmentId: customBag.assignmentId, claimId: claimCustom.claimId, labelCode: customBag.labelCode,
  }, { taskId: customBag.taskId }, 'mumbai-vol')
  assert.equal((await f.request(customSiteId)).deliveredQuantity, 6)

  // Frontend geography, directions & city Open-Meteo weather integration work with dynamic places
  const merged = mergeConfiguredPlaces(pickupsRes.places)
  assert.ok(merged.sites.some(s => s.id === customSiteId && s.city === 'Mumbai'))
  await f.send('POST /field', { action: 'observe', siteId: customSiteId, clientRequestId: 'custom-recount',
    peopleLacking: 0, exposure: 'Outdoors', ageBands: { unknown: true }, notes: '' }, undefined, 'mumbai-vol')
  assert.ok((await f.send('GET /field')).observations.some(o => o.siteId === customSiteId && o.peopleLacking === 0))
  const resolvedSite = getReliefSite(customSiteId, merged.sites)
  assert.ok(resolvedSite)
  assert.match(mapsUrl(resolvedSite), /19\.0419/)
  assert.match(mapsUrl(pickupsRes.places.points[0]), /19\.0512/)

  const sampleForecast = parseWeatherResponse(
    CITY_WEATHER_LOCATIONS.map((loc, idx) => ({
      latitude: loc.latitude,
      longitude: loc.longitude,
      utc_offset_seconds: 19800,
      hourly: {
        time: ['2026-12-18T18:00', '2026-12-19T02:00', '2026-12-19T07:00'],
        temperature_2m: idx === 1 ? [21.5, 19.2, 20.1] : [12.0, 8.5, 9.5],
        apparent_temperature: idx === 1 ? [21.0, 18.8, 19.8] : [11.0, 7.5, 8.8],
      },
      daily: { time: ['2026-12-18', '2026-12-19'], temperature_2m_min: idx === 1 ? [19.2, 19.0] : [8.5, 8.2] },
    })),
    {
      locations: CITY_WEATHER_LOCATIONS,
      now: new Date('2026-12-18T15:00:00Z'),
    },
  )
  assert.ok(buildWeatherUrl(CITY_WEATHER_LOCATIONS).includes('mumbai') === false) // coordinates only
  const siteForecast = forecastForPlace(customSiteId, sampleForecast.locations, merged.sites)
  assert.equal(siteForecast.id, 'mumbai')
  const overnight = overnightMinimumForPlace(customSiteId, sampleForecast.locations, {
    on: new Date('2026-12-18T15:00:00Z'),
    extraPlaces: merged.sites,
  })
  assert.equal(overnight.minimum, 19.2)
})
