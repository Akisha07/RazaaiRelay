import test from 'node:test'
import assert from 'node:assert/strict'
import { tasks, seedItem } from '../backend/catalog.mjs'
import { createHandler } from '../backend/service.mjs'
import { createFakeDb } from './fakeDynamo.mjs'
import {
  buildCreateRequestPayload,
  buildLinkedMissionPayload,
  eligibleBundles,
  findSupplies,
  formatEvidenceStatus,
  formatLinkedMissionConflict,
  overview,
  selectedCoverage,
  validateLinkedMissionSelection,
  validateRequestDraft,
  volunteerTasks,
} from '../src/operations.js'
import { loadWorkspace, missionRequest, reliefRequest } from '../src/pickupClient.js'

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
