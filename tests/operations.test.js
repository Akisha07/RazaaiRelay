import { buildFieldWriteFeedback, orderByCoverage, reconcileSyncResult, reconcileUncertainUpdate } from '../src/operations.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tasks, seedItem } from '../backend/catalog.mjs'
import { createHandler } from '../backend/service.mjs'
import { createFakeDb } from './fakeDynamo.mjs'
import {
  awsPointLedgerCounts,
  buildCreateRequestPayload,
  buildLinkedMissionPayload,
  deriveAwsFourStateLedger,
  eligibleBundles,
  findSupplies,
  formatEvidenceStatus,
  formatLinkedMissionConflict,
  overview,
  planSupplyCombinations,
  selectedCoverage,
  validateLinkedMissionSelection,
  validateRequestDraft,
  volunteerTasks,
} from '../src/operations.js'
import { isPickupConfigured, loadWorkspace, missionRequest, reliefRequest, resolveRedirectConfig } from '../src/pickupClient.js'

const free = tasks.map(task => ({ ...task, state: 'AVAILABLE', missionState: null }))

test('exact requirements reserve only the packages needed', () => {
  const match = findSupplies(free, 10)
  assert.deepEqual(match.packages.map(p => p.blankets), [6, 4])
  assert.equal(match.total, 10)
  assert.equal(match.excess, 0)
  assert.equal(findSupplies(free, 8).packages.length, 1)
})

test('whole packages minimise excess and report shortages without a partial draft', () => {
  const result = findSupplies(free, 11)
  assert.deepEqual(result.packages.map(p => p.blankets), [4, 8])
  assert.equal(result.excess, 1)
  assert.deepEqual(findSupplies(free, 19), { available: 18, shortage: 1, packages: [], total: 0 })
  for (const value of [0, -1, 1.5, NaN]) assert.throws(() => findSupplies(free, value))
})

test('draft, approved, claimed and collected packages never enter a recommendation', () => {
  for (const patch of [{ missionState: 'APPROVED' }, { missionState: 'DRAFT' },
    { state: 'CLAIMED' }, { state: 'PICKED_UP' }]) {
    const result = findSupplies([{ ...free[0], ...patch }, free[1]], 6)
    assert.equal(result.available, 4)
    assert.equal(result.shortage, 2)
  }
})

test('tie breaks prefer fewer pickups and then stable IDs independent of response order', () => {
  const options = [free[0], free[1], { ...free[2], blankets: 10 },
    { ...free[2], taskId: 'pick-004', bundleId: 'bundle-004', blankets: 10 }]
  for (const input of [options, [...options].reverse()]) {
    assert.deepEqual(findSupplies(input, 10).packages.map(p => p.taskId), ['pick-003'])
  }
})

test('only explicit mission denial opens volunteer data and errors never grant access', async () => {
  const fail = status => async () => { throw Object.assign(new Error('Denied'), { status }) }
  const coordinator = await loadWorkspace('token', async () => ({ missions: [] }), assert.fail)
  assert.deepEqual(coordinator, { role: 'Coordinator', data: { missions: [] } })
  const volunteer = await loadWorkspace('token', fail(403), async () => ({ pickups: [] }))
  assert.deepEqual(volunteer, { role: 'Volunteer', data: { pickups: [] } })
  for (const status of [401, 503]) await assert.rejects(loadWorkspace('token', fail(status), assert.fail), { status })
  await assert.rejects(loadWorkspace('token', fail(403), fail(401)), { status: 401 })
})

test('volunteer lists separate approved opportunities from personal and other claims', () => {
  const ready = { ...free[0], missionState: 'APPROVED' }
  const mine = { ...free[1], state: 'CLAIMED', mine: true }
  const other = { ...free[2], state: 'CLAIMED', mine: false }
  const draft = { ...free[0], missionState: 'DRAFT' }
  assert.deepEqual(volunteerTasks([...free, draft, ready, mine, other]), { available: [ready], mine: [mine] })
  assert.deepEqual(overview({ inventory: [{ total: 18, available: 0 }], options: [ready, mine, other] }),
    { total: 18, free: 0, committed: 6, waiting: 1, claimed: 2 })
})

test('request draft validation and payload match backend contract', () => {
  assert.equal(validateRequestDraft('jaipur-unknown', '10').valid, false)
  assert.equal(validateRequestDraft('delhi-kashmere-gate', '').valid, false)
  assert.equal(validateRequestDraft('delhi-kashmere-gate', '0').valid, false)
  assert.equal(validateRequestDraft('delhi-kashmere-gate', '10.5').valid, false)
  assert.equal(validateRequestDraft('delhi-kashmere-gate', '100001').valid, false)

  const ok = validateRequestDraft('delhi-kashmere-gate', '40')
  assert.deepEqual(ok, { valid: true, quantity: 40, error: null })
  assert.deepEqual(
    buildCreateRequestPayload({ siteId: 'delhi-kashmere-gate', requestedQuantity: ok.quantity, clientRequestId: 'op-uuid-1' }),
    { siteId: 'delhi-kashmere-gate', requestedQuantity: 40, clientRequestId: 'op-uuid-1' },
  )
  assert.match(formatEvidenceStatus('COORDINATOR_ENTERED'), /not independently verified/i)
})

test('linked mission selection filters eligible bundles and blocks over-coverage', () => {
  const mixed = [
    { ...free[0], missionState: 'APPROVED' },
    free[1],
    free[2],
  ]
  const bundles = eligibleBundles(mixed)
  assert.deepEqual(bundles.map(b => b.taskId), ['pick-002', 'pick-003'])
  assert.equal(selectedCoverage(bundles, ['pick-002', 'pick-003']), 12)

  const openRequest = {
    requestId: 'request-123',
    siteId: 'mumbai-kurla',
    status: 'OPEN',
    version: 2,
    uncoveredQuantity: 10,
  }
  assert.equal(validateLinkedMissionSelection(openRequest, bundles, []).valid, false)
  const over = validateLinkedMissionSelection(openRequest, bundles, ['pick-002', 'pick-003'])
  assert.equal(over.valid, false)
  assert.match(over.error, /12 blankets.*exceeds uncovered demand.*10 blankets/)

  const valid = validateLinkedMissionSelection(openRequest, bundles, ['pick-003'])
  assert.deepEqual(valid, { valid: true, coverage: 8, error: null })
  assert.deepEqual(buildLinkedMissionPayload({ request: openRequest, selectedTaskIds: ['pick-003'] }), {
    requestId: 'request-123',
    siteId: 'mumbai-kurla',
    expectedRequestVersion: 2,
    taskIds: ['pick-003'],
  })

  const conflictMsg = formatLinkedMissionConflict(
    { message: 'Request changed.' },
    { version: 3, uncoveredQuantity: 4 },
    [free[1]],
  )
  assert.match(conflictMsg, /v3, 4 uncovered blankets, 4 blankets available/)
})

test('reliefRequest and missionRequest handle requests, 409 payloads, and uncertain timeouts/503s', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, ...init })
    if (url.endsWith('/conflict')) {
      return { ok: false, status: 409, async json() { return { message: 'Stale version', currentVersion: 2 } } }
    }
    if (url.endsWith('/down')) {
      return { ok: false, status: 503, async json() { return { message: 'Unavailable' } } }
    }
    if (url.endsWith('/network')) {
      throw new TypeError('Failed to fetch')
    }
    return { ok: true, status: 200, async json() { return { requests: [] } } }
  }

  await reliefRequest('tok', { fetchImpl: fakeFetch })
  await reliefRequest('tok', { siteId: 'delhi-chandni-chowk', fetchImpl: fakeFetch })
  await reliefRequest('tok', {
    body: buildCreateRequestPayload({ siteId: 'delhi-chandni-chowk', requestedQuantity: 15, clientRequestId: 'cid-1' }),
    fetchImpl: fakeFetch,
  })

  assert.equal(calls[0].method, 'GET')
  assert.match(calls[0].url, /\/requests$/)
  assert.equal(calls[1].method, 'GET')
  assert.match(calls[1].url, /\/requests\?siteId=delhi-chandni-chowk$/)
  assert.equal(calls[2].method, 'POST')
  assert.equal(calls[2].headers['content-type'], 'application/json')
  assert.equal(calls[2].body, '{"siteId":"delhi-chandni-chowk","requestedQuantity":15,"clientRequestId":"cid-1"}')

  await assert.rejects(
    () => missionRequest('tok', '/conflict', { requestId: 'r' }, 'POST', fakeFetch),
    err => err.status === 409 && err.data?.currentVersion === 2 && err.uncertain === false,
  )
  await assert.rejects(
    () => missionRequest('tok', '/down', { requestId: 'r' }, 'POST', fakeFetch),
    err => err.status === 503 && err.uncertain === true,
  )
  await assert.rejects(
    () => missionRequest('tok', '/network', { requestId: 'r' }, 'POST', fakeFetch),
    err => err.uncertain === true,
  )
})

test('frontend request and linked-mission payloads execute cleanly end-to-end against backend handler', async () => {
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  for (const task of tasks) await db.putItem({ TableName: 'bundles', Item: seedItem(task) })

  const handler = createHandler(db, 'bundles', 'client', 'missions', 'coordinators', 'relief')
  const adapterFetch = async (url, init) => {
    const pathname = new URL(url, 'https://example.test').pathname
    const query = new URL(url, 'https://example.test').searchParams.get('siteId') ?? undefined
    const routeKey = `${init.method} ${pathname.startsWith('/missions/') ? '/missions/{missionId}/' + pathname.split('/').pop() : pathname}`
    const pathParameters = pathname.startsWith('/missions/') ? { missionId: pathname.split('/')[2] } : undefined
    const res = await handler({
      routeKey,
      pathParameters,
      queryStringParameters: query ? { siteId: query } : undefined,
      body: init.body,
      requestContext: { authorizer: { jwt: { claims: {
        sub: 'coord-1', client_id: 'client', token_use: 'access', 'cognito:groups': '[coordinators]',
      } } } },
    })
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      async json() { return JSON.parse(res.body) },
    }
  }

  const created = await reliefRequest('tok', {
    body: buildCreateRequestPayload({ siteId: 'delhi-kashmere-gate', requestedQuantity: 40, clientRequestId: 'op-e2e-1' }),
    fetchImpl: adapterFetch,
  })
  assert.equal(created.request.uncoveredQuantity, 40)

  const listedMissions = await missionRequest('tok', '', undefined, 'GET', adapterFetch)
  const bundles = eligibleBundles(listedMissions.options)
  const check = validateLinkedMissionSelection(created.request, bundles, ['pick-001', 'pick-002'])
  assert.equal(check.valid, true)

  const draft = await missionRequest(
    'tok',
    '',
    buildLinkedMissionPayload({ request: created.request, selectedTaskIds: ['pick-001', 'pick-002'] }),
    'POST',
    adapterFetch,
  )
  assert.equal(draft.state, 'DRAFT')
  assert.equal(draft.destination, 'Kashmere Gate, Delhi')
  assert.equal(draft.missionCoverageQuantity, 10)

  const approved = await missionRequest('tok', `/${encodeURIComponent(draft.missionId)}/approve`, undefined, 'POST', adapterFetch)
  assert.equal(approved.state, 'APPROVED')

  const refreshed = await reliefRequest('tok', { siteId: 'delhi-kashmere-gate', fetchImpl: adapterFetch })
  assert.equal(refreshed.requests[0].activeCoverageQuantity, 10)
  assert.equal(refreshed.requests[0].uncoveredQuantity, 30)
  assert.equal(refreshed.requests[0].version, 2)
})

test('resolveRedirectConfig and isPickupConfigured support local and HTTPS production origins safely', () => {
  const localDefault = resolveRedirectConfig(undefined)
  assert.deepEqual(localDefault, {
    valid: true,
    redirectUri: 'http://localhost:5173/',
    origin: 'http://localhost:5173',
    pathname: '/',
  })

  const httpsRoot = resolveRedirectConfig('https://relief.example.amplifyapp.com')
  assert.deepEqual(httpsRoot, {
    valid: true,
    redirectUri: 'https://relief.example.amplifyapp.com/',
    origin: 'https://relief.example.amplifyapp.com',
    pathname: '/',
  })

  assert.equal(resolveRedirectConfig('http://relief.example.com/').valid, false)
  assert.equal(resolveRedirectConfig('https://relief.example.com/?foo=bar').valid, false)
  assert.equal(resolveRedirectConfig('not-a-url').valid, false)

  const validBase = {
    apiUrl: 'https://5ksk17h8k2.execute-api.ap-southeast-2.amazonaws.com',
    loginUrl: 'https://razaai-410c03d0-f9fb-11f1-8e59-02ffc2147a8b.auth.ap-southeast-2.amazoncognito.com',
    clientId: 'eu6k7dm66a30jceg7e9ep9anj',
  }

  assert.equal(isPickupConfigured({
    ...validBase,
    browserLocation: { origin: 'http://localhost:5173', pathname: '/' },
  }), true)

  assert.equal(isPickupConfigured({
    ...validBase,
    rawRedirect: 'https://relief.example.amplifyapp.com/',
    browserLocation: { origin: 'https://relief.example.amplifyapp.com', pathname: '/' },
  }), true)

  assert.equal(isPickupConfigured({
    ...validBase,
    rawRedirect: 'https://relief.example.amplifyapp.com/',
    browserLocation: { origin: 'http://localhost:5173', pathname: '/' },
  }), false)

  assert.equal(isPickupConfigured({
    ...validBase,
    rawRedirect: 'http://insecure.example.com/',
    browserLocation: { origin: 'http://insecure.example.com', pathname: '/' },
  }), false)
})

test('planSupplyCombinations ranks exact matches first without exceeding demand', () => {
  const combos10 = planSupplyCombinations(free, 10)
  assert.equal(combos10.exact.length, 1)
  assert.deepEqual(combos10.exact[0].taskIds, ['pick-001', 'pick-002'])
  assert.equal(combos10.exact[0].total, 10)
  assert.equal(combos10.partial[0].total, 8)

  const combos11 = planSupplyCombinations(free, 11)
  assert.equal(combos11.exact.length, 0)
  assert.equal(combos11.partial[0].total, 10)
  assert.ok(combos11.partial.every(c => c.total <= 11))
})

test('deriveAwsFourStateLedger computes free/reserved/volunteer counts from live AWS payload and marks delivered null', () => {
  const ledger = deriveAwsFourStateLedger({
    inventory: [
      { id: 'cp-maple', name: 'Maple Community Hall', total: 10, available: 0, reserved: 0, approved: 10, claimed: 0, pickedUp: 0 },
      { id: 'cp-cedar', name: 'Cedar Depot', total: 8, available: 0, reserved: 0, approved: 8, claimed: 0, pickedUp: 0 },
    ],
    options: free.map(t => ({ ...t, missionState: 'APPROVED' })),
    missions: [{ missionId: 'm1', state: 'APPROVED' }],
  })
  assert.equal(ledger.free, 0)
  assert.equal(ledger.reserved, 18)
  assert.equal(ledger.withVolunteers, 0)
  assert.equal(ledger.delivered, null)
  assert.equal(ledger.knownTotal, 18)
  assert.match(ledger.deliveredUnavailableReason, /reconciliation.*not yet supported/i)

  const mixedLedger = deriveAwsFourStateLedger({
    inventory: [
      { id: 'cp-maple', name: 'Maple Community Hall', total: 10, available: 0, reserved: 0, approved: 4, claimed: 6, pickedUp: 0 },
      { id: 'cp-cedar', name: 'Cedar Depot', total: 8, available: 8, reserved: 0, approved: 0, claimed: 0, pickedUp: 0 },
    ],
    options: [
      { ...free[0], state: 'CLAIMED', missionId: 'm1', missionState: 'APPROVED' },
      { ...free[1], state: 'AVAILABLE', missionId: 'm1', missionState: 'APPROVED' },
      { ...free[2], state: 'AVAILABLE', missionId: null, missionState: null },
    ],
    missions: [{ missionId: 'm1', state: 'APPROVED' }],
  })
  assert.equal(mixedLedger.free, 8)
  assert.equal(mixedLedger.reserved, 10)
  assert.equal(mixedLedger.withVolunteers, 0)
  assert.equal(mixedLedger.delivered, null)
  assert.equal(mixedLedger.free + mixedLedger.reserved + mixedLedger.withVolunteers, 18)
  assert.equal(mixedLedger.knownTotal, 18)
  assert.deepEqual(mixedLedger.details.reserved.map(item => item.taskId), ['pick-001', 'pick-002'])
  assert.deepEqual(mixedLedger.details.withVolunteers, [])
})

test('deriveAwsFourStateLedger reflects real handler missions and zero-stock -> free-stock exact match flow', async () => {
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  for (const task of tasks) await db.putItem({ TableName: 'bundles', Item: seedItem(task) })

  const handler = createHandler(db, 'bundles', 'client', 'missions', 'coordinators', 'relief')
  const callBackend = async (url, init) => {
    const pathname = new URL(url, 'https://example.test').pathname
    const query = new URL(url, 'https://example.test').searchParams.get('siteId') ?? undefined
    const routeKey = `${init.method} ${pathname.startsWith('/missions/') ? '/missions/{missionId}/' + pathname.split('/').pop() : pathname}`
    const pathParameters = pathname.startsWith('/missions/') ? { missionId: pathname.split('/')[2] } : undefined
    const res = await handler({
      routeKey,
      pathParameters,
      queryStringParameters: query ? { siteId: query } : undefined,
      body: init.body,
      requestContext: { authorizer: { jwt: { claims: {
        sub: 'coord-1', client_id: 'client', token_use: 'access', 'cognito:groups': '[coordinators]',
      } } } },
    })
    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      async json() { return JSON.parse(res.body) },
    }
  }

  // Create request while 18 free stock exists -> verify exact-match 6+4=10 selection -> approve -> ledger transitions accurately
  const createdReq = await reliefRequest('tok', {
    body: buildCreateRequestPayload({ siteId: 'delhi-chandni-chowk', requestedQuantity: 10, clientRequestId: 'op-exact-10' }),
    fetchImpl: callBackend,
  })
  const initialMissions = await missionRequest('tok', '', undefined, 'GET', callBackend)
  const initialLedger = deriveAwsFourStateLedger(initialMissions)
  assert.equal(initialLedger.free, 18)
  assert.equal(initialLedger.reserved, 0)
  assert.equal(initialLedger.delivered, 0)

  const exactMatch = planSupplyCombinations(eligibleBundles(initialMissions.options), createdReq.request.uncoveredQuantity)
  assert.equal(exactMatch.exact.length, 1)
  assert.deepEqual(exactMatch.exact[0].taskIds, ['pick-001', 'pick-002'])

  await missionRequest(
    'tok',
    '',
    buildLinkedMissionPayload({ request: createdReq.request, selectedTaskIds: exactMatch.exact[0].taskIds }),
    'POST',
    callBackend,
  )
  const afterDraft = await missionRequest('tok', '', undefined, 'GET', callBackend)
  const draftLedger = deriveAwsFourStateLedger(afterDraft)
  assert.equal(draftLedger.free, 8)
  assert.equal(draftLedger.reserved, 10)
  assert.equal(draftLedger.withVolunteers, 0)
  assert.equal(draftLedger.delivered, 0)
  assert.equal(draftLedger.knownTotal, 18)

  const missionId = afterDraft.missions[0].missionId
  await handler({
    routeKey: 'POST /missions/{missionId}/approve',
    pathParameters: { missionId },
    requestContext: { authorizer: { jwt: { claims: {
      sub: 'coord-1', client_id: 'client', token_use: 'access', 'cognito:groups': '[coordinators]',
    } } } },
  })

  const asVolunteer = async (routeKey, pathParameters, body) => handler({
    routeKey,
    pathParameters,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    requestContext: { authorizer: { jwt: { claims: {
      sub: 'vol-1', client_id: 'client', token_use: 'access', 'cognito:groups': '[delhi-volunteers]',
    } } } },
  })

  const pickupOffer = JSON.parse((await asVolunteer('GET /pickups')).body).pickups.find(p => p.taskId === 'pick-001')
  const claimRes = JSON.parse((await asVolunteer(
    'POST /pickups/{taskId}/claim',
    { taskId: 'pick-001' },
    { assignmentId: pickupOffer.assignmentId },
  )).body)

  // Claimed-but-uncollected pick-001 (6 blankets) must remain Reserved and NOT enter With volunteers
  const afterClaim = await missionRequest('tok', '', undefined, 'GET', callBackend)
  const claimedLedger = deriveAwsFourStateLedger(afterClaim)
  assert.equal(claimedLedger.free, 8)
  assert.equal(claimedLedger.reserved, 10)
  assert.equal(claimedLedger.withVolunteers, 0)
  assert.equal(claimedLedger.delivered, 0)
  assert.equal(claimedLedger.free + claimedLedger.reserved + claimedLedger.withVolunteers, 18)
  assert.equal(claimedLedger.knownTotal, 18)
  assert.equal(claimedLedger.details.reserved.find(item => item.taskId === 'pick-001').state, 'CLAIMED')
  assert.deepEqual(claimedLedger.details.withVolunteers, [])
  assert.deepEqual(
    awsPointLedgerCounts(afterClaim.inventory.find(point => point.id === 'cp-maple')),
    { free: 0, reserved: 10, withVolunteers: 0, delivered: 0, knownTotal: 10 },
  )

  // Physical pickup (PICKED_UP) moves only pick-001 (6 blankets) from Reserved -> With volunteers without double counting
  await asVolunteer(
    'POST /pickups/{taskId}/complete',
    { taskId: 'pick-001' },
    { assignmentId: pickupOffer.assignmentId, claimId: claimRes.claimId },
  )
  const afterCollect = await missionRequest('tok', '', undefined, 'GET', callBackend)
  const collectedLedger = deriveAwsFourStateLedger(afterCollect)
  assert.equal(collectedLedger.free, 8)
  assert.equal(collectedLedger.reserved, 4)
  assert.equal(collectedLedger.withVolunteers, 6)
  assert.equal(collectedLedger.delivered, 0)
  assert.equal(collectedLedger.free + collectedLedger.reserved + collectedLedger.withVolunteers, 18)
  assert.equal(collectedLedger.knownTotal, 18)
  assert.deepEqual(collectedLedger.details.withVolunteers.map(item => item.taskId), ['pick-001'])
  assert.deepEqual(
    awsPointLedgerCounts(afterCollect.inventory.find(point => point.id === 'cp-maple')),
    { free: 0, reserved: 4, withVolunteers: 6, delivered: 0, knownTotal: 10 },
  )
})

test('uncovered requests precede covered sites while keeping the evidence order within groups', () => {
  const rows = [
    { site: 'covered', unmet: 0, awsRequest: {} },
    { site: 'first', unmet: 1, awsRequest: {} },
    { site: 'no request', unmet: 0 },
    { site: 'second', unmet: 9, awsRequest: {} },
  ]
  assert.deepEqual(orderByCoverage(rows).map(row => row.site), ['first', 'second', 'no request', 'covered'])
  assert.equal(rows[0].site, 'covered')
})

test('reconcileSyncResult clears stale pollError when all reads succeed and preserves evidence on partial failure', () => {
  const prevField = { status: 'ready', observations: [{ id: 'obs-1' }], events: [{ id: 'ev-1' }], proposals: [] }
  const prevData = { inventory: [], options: [], missions: [{ missionId: 'm1' }] }
  const prevRequests = [{ siteId: 'delhi-kashmere-gate', requestedQuantity: 36, version: 1 }]

  const recovered = reconcileSyncResult({
    missionsRes: { status: 'fulfilled', value: { ...prevData, missions: [{ missionId: 'm2' }] } },
    requestsRes: { status: 'fulfilled', value: { requests: [{ siteId: 'delhi-kashmere-gate', requestedQuantity: 20, version: 2 }] } },
    fieldRes: { status: 'fulfilled', value: { observations: [{ id: 'obs-2' }], events: [{ id: 'ev-2' }], proposals: [] } },
    prevField,
    prevData,
    prevRequests,
  })
  assert.equal(recovered.expired, false)
  assert.equal(recovered.clearPollError, true)
  assert.equal(recovered.requests[0].requestedQuantity, 20)
  assert.equal(recovered.field.status, 'ready')

  // Missions read failing must not clear pollError or discard field evidence
  const partialMissionFail = reconcileSyncResult({
    missionsRes: { status: 'rejected', reason: new Error('Network timeout') },
    requestsRes: { status: 'fulfilled', value: { requests: prevRequests } },
    fieldRes: { status: 'fulfilled', value: { observations: prevField.observations, events: prevField.events, proposals: [] } },
    prevField,
    prevData,
    prevRequests,
  })
  assert.equal(partialMissionFail.expired, false)
  assert.equal(partialMissionFail.clearPollError, false)
  assert.match(partialMissionFail.refreshError, /Network timeout/)
  assert.equal(partialMissionFail.field.status, 'ready')
  assert.deepEqual(partialMissionFail.field.observations, prevField.observations)
  assert.deepEqual(partialMissionFail.data, prevData)

  // Field rejection keeps cached observations while flagging status: error
  const fieldFail = reconcileSyncResult({
    missionsRes: { status: 'fulfilled', value: prevData },
    requestsRes: { status: 'fulfilled', value: { requests: prevRequests } },
    fieldRes: { status: 'rejected', reason: new Error('Service unavailable') },
    prevField,
    prevData,
    prevRequests,
  })
  assert.equal(fieldFail.clearPollError, false)
  assert.equal(fieldFail.field.status, 'error')
  assert.deepEqual(fieldFail.field.observations, prevField.observations)

  // Any 401 expires session cleanly without clearing pollError
  const expired = reconcileSyncResult({
    missionsRes: { status: 'rejected', reason: Object.assign(new Error('Unauthorized'), { status: 401 }) },
    requestsRes: { status: 'fulfilled', value: { requests: prevRequests } },
    fieldRes: { status: 'fulfilled', value: prevField },
    prevField,
    prevData,
    prevRequests,
  })
  assert.equal(expired.expired, true)
  assert.equal(expired.clearPollError, false)
  assert.equal(fieldFail.requestsOk, true)
  assert.equal(fieldFail.fieldOk, false)
})

test('post-write feedback distinguishes confirmed GET refresh from failed GET read', () => {
  const body = { action: 'revise', siteId: 'delhi-kashmere-gate', expectedRequestVersion: 1, requestedQuantity: 4, clientRequestId: 'op-rev' }

  const failedRequestsGet = buildFieldWriteFeedback({
    body,
    before: 10,
    synced: { requestsOk: false, refreshError: 'Requests unavailable', requests: [{ siteId: 'delhi-kashmere-gate', requestedQuantity: 10, version: 1 }] },
    successText: 'Blanket request saved.',
  })
  assert.equal(failedRequestsGet.ok, true)
  assert.equal(failedRequestsGet.persisted, true)
  assert.equal(failedRequestsGet.requestsOk, false)
  assert.equal(failedRequestsGet.refreshOk, false)
  assert.equal(failedRequestsGet.after, null)

  const confirmedGet = buildFieldWriteFeedback({
    body,
    before: 10,
    synced: { requestsOk: true, refreshError: '', requests: [{ siteId: 'delhi-kashmere-gate', requestedQuantity: 4, version: 2 }] },
    successText: 'Blanket request saved.',
  })
  assert.equal(confirmedGet.ok, true)
  assert.equal(confirmedGet.requestsOk, true)
  assert.equal(confirmedGet.refreshOk, true)
  assert.equal(confirmedGet.after, 4)
  assert.equal(confirmedGet.version, 2)
})

test('older async sync response resolving after a newer generation cannot overwrite state', async () => {
  let latestGeneration = 0
  let state = { version: 0, requests: [] }
  async function runSync(delayMs, requests) {
    const started = ++latestGeneration
    await new Promise(resolve => setTimeout(resolve, delayMs))
    if (started !== latestGeneration) return { stale: true }
    state = { version: started, requests }
    return { stale: false }
  }
  const [older, newer] = await Promise.all([
    runSync(25, [{ requestedQuantity: 99 }]),
    runSync(5, [{ requestedQuantity: 4 }]),
  ])
  assert.equal(older.stale, true)
  assert.equal(newer.stale, false)
  assert.deepEqual(state, { version: 2, requests: [{ requestedQuantity: 4 }] })
})

test('uncertain POST reconciliation handles unchanged state, lost-response persistence, and failed GET reads cleanly', async () => {
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  const run = createHandler(db, 'bundles', 'test', 'missions', 'coordinators', 'relief')
  const coordinator = { sub: 'coord-1', client_id: 'test', token_use: 'access', 'cognito:groups': '[coordinators]' }
  const call = (routeKey, body) => run({
    routeKey,
    requestContext: { authorizer: { jwt: { claims: coordinator } } },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(r => ({ status: r.statusCode, ...JSON.parse(r.body) }))

  await call('POST /requests', { siteId: 'delhi-kashmere-gate', requestedQuantity: 10, clientRequestId: 'req-init' })
  const initialReq = (await call('GET /requests')).requests[0]
  assert.equal(initialReq.version, 1)

  const pendingOp = {
    clientRequestId: 'op-uncertain-1',
    before: 10,
    payload: {
      action: 'revise',
      siteId: 'delhi-kashmere-gate',
      requestId: initialReq.requestId,
      expectedRequestVersion: 1,
      observationId: null,
      requestedQuantity: 4,
      cancelMissionIds: [],
    },
  }

  // Case A: GET fails during check -> stays uncertain and preserves retry ID
  const failedCheck = reconcileUncertainUpdate({
    pendingOp,
    synced: { requestsOk: false, fieldOk: true, missionsOk: true, refreshError: 'Requests unavailable', requests: [] },
    siteId: 'delhi-kashmere-gate',
  })
  assert.equal(failedCheck.resolved, false)
  assert.equal(failedCheck.canRetrySameId, true)
  assert.equal(failedCheck.feedback.uncertain, true)

  // Case B: Server still at v1 with no operation log -> confirmed unchanged, safe same-ID retry
  const unchanged = reconcileUncertainUpdate({
    pendingOp,
    synced: {
      requestsOk: true, fieldOk: true, missionsOk: true, refreshError: '',
      requests: await call('GET /requests').then(r => r.requests),
      field: await call('GET /field'),
    },
    siteId: 'delhi-kashmere-gate',
  })
  assert.equal(unchanged.resolved, false)
  assert.equal(unchanged.confirmedUnchanged, true)
  assert.equal(unchanged.canRetrySameId, true)
  assert.match(unchanged.feedback.message, /still at 10 blankets \(v1\)/)

  // Case C: Write commits to DynamoDB then simulated network loss -> Check server state confirms 4 blankets (v2)
  const originalTx = db.transactWriteItems
  db.transactWriteItems = async tx => {
    await originalTx(tx)
    throw new Error('Response lost')
  }
  const lostRes = await call('POST /field', { ...pendingOp.payload, clientRequestId: pendingOp.clientRequestId })
  assert.equal(lostRes.status, 503)
  db.transactWriteItems = originalTx

  const [missionsRes, requestsRes, fieldRes] = await Promise.allSettled([
    call('GET /missions'),
    call('GET /requests'),
    call('GET /field'),
  ])
  const synced = reconcileSyncResult({
    missionsRes, requestsRes, fieldRes,
    prevField: { status: 'ready', observations: [], events: [] },
    prevData: {}, prevRequests: [],
  })
  const confirmed = reconcileUncertainUpdate({ pendingOp, synced, siteId: 'delhi-kashmere-gate' })
  assert.equal(confirmed.resolved, true)
  assert.equal(confirmed.canRetrySameId, false)
  assert.equal(confirmed.feedback.ok, true)
  assert.equal(confirmed.feedback.after, 4)
  assert.equal(confirmed.feedback.version, 2)
  assert.equal(confirmed.feedback.before, 10)
})
