import { deriveAwsFourStateLedger } from '../src/operations.js'
import { adjustment } from '../src/drift.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../backend/service.mjs'
import { activeRequestKey } from '../backend/requests.mjs'
import { tasks, seedItem } from '../backend/catalog.mjs'
import { createFakeDb } from './fakeDynamo.mjs'

const site = 'delhi-kashmere-gate'
const [six, four, eight] = tasks.map(task => task.taskId)

async function fixture(quantity = 40) {
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  for (const task of tasks) await db.putItem({ TableName: 'bundles', Item: seedItem(task) })
  const run = createHandler(db, 'bundles', 'client', 'missions', 'coordinators', 'relief')
  async function call(routeKey, body, pathParameters, sub = 'coord') {
    const claims = { sub, client_id: 'client', token_use: 'access' }
    if (sub === 'coord') claims['cognito:groups'] = '[coordinators]'
    else if (sub === 'alice' || sub === 'bob') claims['cognito:groups'] = '[delhi-volunteers]'
    const response = await run({
      routeKey, pathParameters, body: JSON.stringify(body),
      requestContext: { authorizer: { jwt: { claims } } },
    })
    return { code: response.statusCode, ...JSON.parse(response.body) }
  }
  const open = async (siteId, requestedQuantity) => {
    const response = await call('POST /requests', { siteId, requestedQuantity, clientRequestId: siteId })
    assert.equal(response.code, 201)
    return response.request
  }
  const initial = await open(site, quantity)
  const request = async (siteId = site) => (await call('GET /requests')).requests.find(r => r.siteId === siteId)
  const create = (taskIds, req = initial, extra = {}) => call('POST /missions', {
    siteId: req.siteId, requestId: req.requestId, expectedRequestVersion: req.version, taskIds, ...extra,
  })
  const missions = () => call('GET /missions')
  const approve = missionId => call('POST /missions/{missionId}/approve', undefined, { missionId })
  const cancel = missionId => call('POST /missions/{missionId}/cancel', undefined, { missionId })
  const offers = async () => (await call('GET /pickups', undefined, undefined, 'alice')).pickups
  const pickup = (action, body) => call('POST /pickups/{taskId}/' + action, body, { taskId: six }, 'alice')
  const changeRequest = async patch => {
    const target = { TableName: 'relief', Key: activeRequestKey(site) }
    const { Item } = await db.getItem(target)
    await db.putItem({ TableName: target.TableName, Item: { ...Item, ...patch } })
  }
  return { db, call, open, initial, request, create, missions, approve, cancel, offers, pickup, changeRequest }
}

// Change the stored state after the handler has validated its reads but
// before the fake evaluates any conditional writes.
function beforeCommit(db, change) {
  const transact = db.transactWriteItems
  db.transactWriteItems = async tx => {
    db.transactWriteItems = transact
    await change()
    return transact(tx)
  }
}

test('draft covers the actual 6 + 4 packages, independent of the mission target; approval adds nothing', async () => {
  const f = await fixture()
  const draft = await f.create([six, four], f.initial, { requirement: 9 })
  assert.equal(draft.code, 201)
  assert.equal(draft.state, 'DRAFT')
  assert.equal(draft.destination, 'Kashmere Gate, Delhi')
  assert.equal(draft.requirement, 9)
  assert.equal(draft.missionCoverageQuantity, 10)
  assert.equal(draft.requestId, f.initial.requestId)
  assert.equal(draft.siteId, site)
  const expected = { ...f.initial, activeCoverageQuantity: 10, uncoveredQuantity: 30, version: 2 }
  assert.deepEqual(await f.request(), expected)
  assert.equal((await f.missions()).inventory[0].reserved, 10)
  const approval = await f.approve(draft.missionId)
  assert.equal(approval.missionCoverageQuantity, 10)
  assert.equal((await f.approve(draft.missionId)).replay, true)
  assert.deepEqual(await f.request(), expected)
  assert.equal((await f.offers())[0].destination, draft.destination)
})

test('two missions share demand; cancelling either phase restores only its own coverage once', async () => {
  const f = await fixture()
  const first = await f.create([six, four])
  const second = await f.create([eight], await f.request())
  assert.equal(second.code, 201)
  assert.equal((await f.approve(first.missionId)).code, 200)
  assert.deepEqual(await f.request(), { ...f.initial, activeCoverageQuantity: 18, uncoveredQuantity: 22, version: 3 })
  const result = await f.cancel(first.missionId)
  assert.equal(result.code, 200)
  assert.equal(result.missionCoverageQuantity, 10)
  assert.equal((await f.cancel(first.missionId)).replay, true)
  assert.deepEqual(await f.request(), { ...f.initial, activeCoverageQuantity: 8, uncoveredQuantity: 32, version: 4 })
  const view = await f.missions()
  const cancelled = view.missions.find(m => m.missionId === first.missionId)
  assert.equal(cancelled.progress.committed, 0)
  assert.equal(cancelled.missionCoverageQuantity, 10)
  assert.deepEqual(view.inventory.map(p => p.available), [10, 0])
  assert.equal((await f.cancel(second.missionId)).code, 200)
  assert.deepEqual(await f.request(), { ...f.initial, version: 5 })
})

test('stale or replayed creates reject without reserving, even when enough demand remains', async () => {
  const f = await fixture()
  assert.equal((await f.create([six])).code, 201)
  for (const task of [four, six]) {
    const stale = await f.create([task])
    assert.equal(stale.code, 409)
    assert.equal(stale.currentVersion, 2)
  }
  assert.equal((await f.missions()).missions.length, 1)
  assert.equal((await f.request()).activeCoverageQuantity, 6)
})

test('concurrent disjoint selections cannot jointly exceed demand or reuse a version', async () => {
  const f = await fixture(10)
  const results = await Promise.all([f.create([six]), f.create([eight])])
  assert.deepEqual(results.map(r => r.code).sort(), [201, 409])
  const winner = results.find(r => r.code === 201)
  const current = await f.request()
  assert.equal(current.activeCoverageQuantity, winner.missionCoverageQuantity)
  assert.equal(current.version, 2)
  assert.equal((await f.missions()).missions.length, 1)
  const remaining = winner.missionCoverageQuantity === 6 ? eight : six
  assert.equal((await f.create([remaining], current, { requirement: 1 })).code, 409)
  assert.deepEqual(await f.request(), current)
})

test('missing, mismatched, closed and malformed links cannot fall back to legacy creation', async () => {
  const f = await fixture()
  assert.equal((await f.create([six], f.initial, { siteId: 'mumbai-kurla' })).code, 404)
  const other = await f.open('mumbai-kurla', 40)
  assert.equal((await f.create([six], other, { requestId: f.initial.requestId })).code, 409)
  for (const extra of [{ destination: 'park' }, { missionCoverageQuantity: 1 }, { expectedRequestVersion: 0 },
    { requestId: '' }, { siteId: 'unknown' }, { expectedRequestVersion: undefined }]) {
    assert.equal((await f.create([six], f.initial, extra)).code, 400)
  }
  await f.changeRequest({ status: { S: 'CLOSED' } })
  assert.equal((await f.create([six])).code, 409)
  assert.equal((await f.missions()).missions.length, 0)
})

test('delivered quantities limit new reservations and remain unchanged on cancellation', async () => {
  const f = await fixture(10)
  await f.changeRequest({ deliveredQuantity: { N: '4' } })
  assert.equal((await f.create([eight])).code, 409)
  const draft = await f.create([six])
  const current = await f.request()
  assert.equal(current.uncoveredQuantity, 0)
  assert.equal(current.outstandingQuantity, 6)
  assert.equal((await f.cancel(draft.missionId)).code, 200)
  assert.equal((await f.request()).deliveredQuantity, 4)
})

test('a competing bundle reservation aborts both the new mission and request update', async () => {
  const f = await fixture()
  const other = await f.open('mumbai-worli', 8)
  beforeCommit(f.db, async () => {
    assert.equal((await f.create([four], other)).code, 201)
  })
  assert.equal((await f.create([six, four])).code, 409)
  assert.deepEqual(await f.request(), f.initial)
  const view = await f.missions()
  assert.equal(view.missions.length, 1)
  assert.equal(view.inventory[0].available, 6)
  assert.equal((await f.create([four])).code, 409)
  assert.equal((await f.request(other.siteId)).activeCoverageQuantity, 4)
})

test('transaction pins request identity, version, open state and every balance before reserving', async () => {
  for (const patch of [{ requestId: { S: 'replacement' } }, { status: { S: 'CLOSED' } },
    { version: { N: '2' } }, { activeCoverageQuantity: { N: '39' } },
    { deliveredQuantity: { N: '36' } }, { requestedQuantity: { N: '1' } }]) {
    const f = await fixture()
    beforeCommit(f.db, () => f.changeRequest(patch))
    assert.equal((await f.create([six, four])).code, 409)
    const view = await f.missions()
    assert.equal(view.missions.length, 0)
    assert.deepEqual(view.inventory.map(p => p.available), [10, 8])
    const { Item } = await f.db.getItem({ TableName: 'relief', Key: activeRequestKey(site) })
    assert.equal(Item.activeCoverageQuantity.N, patch.activeCoverageQuantity?.N ?? '0')
  }
})

test('cancellation losing a request race keeps every bundle and mission intact', async () => {
  const f = await fixture()
  const draft = await f.create([six, four])
  beforeCommit(f.db, () => f.changeRequest({ version: { N: '3' } }))
  assert.equal((await f.cancel(draft.missionId)).code, 409)
  const view = await f.missions()
  assert.equal(view.missions[0].state, 'DRAFT')
  assert.equal(view.inventory[0].reserved, 10)
  assert.equal((await f.request()).activeCoverageQuantity, 10)
  assert.equal((await f.cancel(draft.missionId)).code, 200)
  assert.equal((await f.request()).activeCoverageQuantity, 0)
})

test('release, replacement and collection preserve coverage and stale assignment protections', async () => {
  const f = await fixture()
  const draft = await f.create([six])
  await f.approve(draft.missionId)
  const before = await f.request()
  const { assignmentId } = (await f.offers())[0]
  const { claimId } = await f.pickup('claim', { assignmentId })
  assert.ok(claimId)
  assert.equal((await f.cancel(draft.missionId)).code, 409)
  assert.equal((await f.pickup('release', { assignmentId, claimId, reason: 'DELAYED' })).code, 200)
  assert.deepEqual(await f.request(), before)
  assert.equal((await f.pickup('claim', { assignmentId })).code, 409)
  const next = await f.pickup('claim', { assignmentId: (await f.offers())[0].assignmentId })
  assert.equal((await f.pickup('complete', { assignmentId, claimId })).code, 409)
  assert.equal((await f.pickup('complete', { assignmentId: next.assignmentId, claimId: next.claimId })).code, 200)
  assert.equal((await f.cancel(draft.missionId)).code, 409)
  assert.deepEqual(await f.request(), before)
  assert.equal(before.deliveredQuantity, 0)
  assert.equal(before.outstandingQuantity, 40)
})

test('legacy park mission keeps excess physical stock outside request accounting', async () => {
  const f = await fixture()
  const park = await f.call('POST /missions', { destination: 'park', requirement: 10, taskIds: [six, four, eight] })
  assert.equal(park.code, 201)
  assert.equal(park.progress.committed, 18)
  assert.equal(park.requirement, 10)
  assert.ok(!('requestId' in park))
  assert.equal((await f.approve(park.missionId)).code, 200)
  // Historical park reservations predate explicit assignment IDs.
  for (const task of tasks) {
    await f.db.updateItem({
      TableName: 'bundles', Key: { bundleId: { S: task.bundleId } },
      UpdateExpression: 'REMOVE assignmentId',
    })
  }
  assert.equal((await f.offers())[0].assignmentId, park.missionId)
  assert.equal((await f.create([six])).code, 409)
  assert.equal((await f.cancel(park.missionId)).code, 200)
  assert.deepEqual(await f.request(), f.initial)
})

test('coverage underflow or an inconsistent contribution blocks cancellation without freeing stock', async () => {
  const f = await fixture()
  const draft = await f.create([six, four])
  await f.changeRequest({ activeCoverageQuantity: { N: '6' } })
  assert.equal((await f.cancel(draft.missionId)).code, 409)
  assert.equal((await f.missions()).inventory[0].reserved, 10)
  await f.db.updateItem({
    TableName: 'missions', Key: { missionId: { S: draft.missionId } },
    UpdateExpression: 'SET missionCoverageQuantity = :forged',
    ExpressionAttributeValues: { ':forged': { N: '1' } },
  })
  assert.equal((await f.cancel(draft.missionId)).code, 503)
  assert.equal((await f.request()).activeCoverageQuantity, 6)
  assert.equal((await f.offers())[0].missionState, 'DRAFT')
})

test('concurrent cancellation and claim preserve the winning claim and all active coverage', async () => {
  const f = await fixture()
  const draft = await f.create([six, four])
  await f.approve(draft.missionId)
  const { assignmentId } = (await f.offers())[0]
  const before = await f.request()
  beforeCommit(f.db, async () => {
    assert.equal((await f.pickup('claim', { assignmentId })).code, 200)
  })
  assert.equal((await f.cancel(draft.missionId)).code, 409)
  assert.deepEqual(await f.request(), before)
  const view = await f.missions()
  assert.equal(view.missions[0].state, 'APPROVED')
  assert.equal(view.inventory[0].claimed, 6)
  assert.equal(view.inventory[0].approved, 4)
})

test('transaction contention returns 409 but service errors remain uncertain', async () => {
  const f = await fixture()
  for (const [Code, expected] of [['TransactionConflict', 409], ['ThrottlingError', 503]]) {
    f.db.transactWriteItems = async () => {
      throw Object.assign(new Error(), {
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'None' }, { Code }, { Code: 'None' }],
      })
    }
    assert.equal((await f.create([six])).code, expected)
    assert.deepEqual(await f.request(), f.initial)
  }
})

const report = (peopleLacking, clientRequestId = 'report') => ({
  siteId: site, clientRequestId, action: 'observe', peopleLacking, exposure: 'Outdoors',
  notes: 'Fictional count', ageBands: { unknown: true },
})
const revise = (request, requestedQuantity, cancelMissionIds = [], observationId = null) => ({
  action: 'revise', siteId: site, clientRequestId: 'revision', requestId: request.requestId,
  expectedRequestVersion: request.version, requestedQuantity, cancelMissionIds, observationId,
})
const field = (f, body, user) => f.call(body ? 'POST /field' : 'GET /field', body, undefined, user)

test('field history is append-only, retries are safe and only coordinators verify or read history', async () => {
  const f = await fixture()
  const body = report(10)
  for (const patch of [{ reportedBy: 'coord' }, { verified: true }, { peopleLacking: -1 },
    { exposure: 'bad' }, { ageBands: { unknown: true, band0to5: 1 } }]) {
    assert.equal((await field(f, { ...body, ...patch })).code, 400)
  }
  const ageBands = { unknown: false, band0to5: 1, band6to17: 2, band18to59: 4, band60plus: 2, notRecorded: 0 }
  assert.equal((await field(f, { ...body, ageBands })).code, 400)
  ageBands.notRecorded = 1
  body.ageBands = ageBands
  assert.equal((await field(f, body, 'alice')).code, 200)
  assert.equal((await field(f, body, 'alice')).replay, true)
  assert.equal((await field(f, report(4), 'alice')).code, 409)
  assert.equal((await field(f, null, 'alice')).code, 403)
  const [first] = (await field(f)).observations
  assert.equal(first.reportedBy, 'alice')
  assert.equal(first.verification, 'Unverified')
  const verify = { action: 'verify', siteId: site, observationId: first.id, clientRequestId: 'check' }
  assert.equal((await field(f, verify, 'alice')).code, 403)
  assert.equal((await field(f, verify)).code, 200)
  await field(f, report(4, 'next'))
  const { observations, events } = await field(f)
  assert.deepEqual(observations.map(o => o.peopleLacking), [4, 10])
  assert.equal(observations[1].verifiedBy, 'coord')
  assert.equal(observations[1].reportedAt, first.reportedAt)
  assert.equal(events.find(e => e.report?.id === first.id).report.verification, 'Unverified')
  assert.equal((await field(f, { ...verify, clientRequestId: 'old' })).code, 409)
})

test('revision checks coordinator, current evidence, version and delivered floor', async () => {
  const f = await fixture(10)
  await f.changeRequest({ deliveredQuantity: { N: '3' } })
  assert.equal((await field(f, revise(f.initial, 2))).code, 409)
  assert.equal((await field(f, revise(f.initial, 4), 'alice')).code, 403)
  assert.equal((await field(f, revise(f.initial, 4))).code, 200)
  assert.equal((await field(f, { ...revise(f.initial, 8), clientRequestId: 'stale' })).code, 409)
  const current = await f.request()
  assert.equal(current.uncoveredQuantity, 1)
  beforeCommit(f.db, () => field(f, report(7)))
  assert.equal((await field(f, { ...revise(current, 9), clientRequestId: 'race' })).code, 409)
  assert.deepEqual(await f.request(), current)
})

test('Delhi 10 → 4 + 6, explicit release, rebooking and claim through collection', async () => {
  const f = await fixture(10)
  await field(f, report(10))
  const draft = await f.create([six, four])
  await f.approve(draft.missionId)
  await field(f, report(4, 'new'), 'alice')
  const other = await f.open('delhi-sarita-vihar', 6)
  const [latest] = (await field(f)).observations
  await field(f, { action: 'verify', observationId: latest.id, siteId: site, clientRequestId: 'verified' })
  const before = await f.request()
  assert.equal((await field(f, revise(before, 4, [], latest.id))).code, 409)
  const decision = revise(before, 4, [draft.missionId], latest.id)
  assert.equal((await field(f, decision, 'alice')).code, 403)
  assert.equal((await field(f, decision)).code, 200)
  assert.equal((await field(f, decision)).replay, true)
  assert.equal((await f.request()).uncoveredQuantity, 4)
  assert.equal((await f.missions()).inventory[0].available, 10)
  const retained = await f.create([four], await f.request())
  await f.approve(retained.missionId)
  const moved = await f.create([six], other)
  await f.approve(moved.missionId)
  const { assignmentId } = (await f.offers())[0]
  const { claimId } = await f.pickup('claim', { assignmentId })
  assert.equal((await f.missions()).inventory[0].claimed, 6)
  assert.equal((await f.pickup('complete', { assignmentId, claimId })).code, 200)
  assert.equal((await f.pickup('complete', { assignmentId, claimId })).replay, true)
  assert.equal((await f.missions()).inventory[0].pickedUp, 6)
  assert.equal((await f.request()).activeCoverageQuantity, 4)
  assert.equal((await f.request(other.siteId)).activeCoverageQuantity, 6)
  assert.equal((await f.request(other.siteId)).deliveredQuantity, 0)
  const { events } = await field(f)
  assert.equal(events.filter(e => e.before === 10 && e.after === 4).length, 1)
  assert.equal(events.filter(e => e.siteId === other.siteId && e.actor === 'alice').length, 2)
  const { labelCode } = (await f.offers())[0]
  const originalLabel = draft.tasks.find(t => t.taskId === six).labelCode
  assert.notEqual(labelCode, originalLabel)
  assert.equal((await f.pickup('deliver', { assignmentId, claimId, labelCode: originalLabel })).code, 409)
  assert.equal((await f.pickup('deliver', { assignmentId, claimId, labelCode })).code, 200)
  const destination = await f.request(other.siteId)
  assert.deepEqual([destination.activeCoverageQuantity, destination.deliveredQuantity, destination.uncoveredQuantity], [0, 6, 0])
  const ledger = deriveAwsFourStateLedger(await f.missions())
  assert.deepEqual([ledger.free, ledger.reserved, ledger.withVolunteers, ledger.delivered, ledger.knownTotal], [8, 4, 0, 6, 18])
  assert.equal(adjustment(destination, await f.missions(), 6, []).after, 0)
})

test('claim wins during approval, preventing any cancellation, revision or false audit entry', async () => {
  const f = await fixture(10)
  const draft = await f.create([six, four])
  await f.approve(draft.missionId)
  const before = await f.request()
  const decision = revise(before, 4, [draft.missionId])
  const { assignmentId } = (await f.offers())[0]
  beforeCommit(f.db, () => f.pickup('claim', { assignmentId }))
  assert.equal((await field(f, decision)).code, 409)
  assert.equal((await field(f, decision)).code, 409)
  const { claimId } = (await f.offers())[0]
  await f.pickup('complete', { assignmentId, claimId })
  assert.equal((await field(f, decision)).code, 409)
  assert.deepEqual(await f.request(), before)
  assert.equal((await f.missions()).inventory[0].approved, 4)
  assert.equal((await field(f)).events.some(e => e.action === 'revise'), false)
})

test('competing reservation invalidates revision, while successful revision blocks stale pickup', async () => {
  const f = await fixture(10)
  const draft = await f.create([six])
  await f.approve(draft.missionId)
  const { assignmentId } = (await f.offers())[0]
  const before = await f.request()
  beforeCommit(f.db, () => f.create([four], before))
  assert.equal((await field(f, revise(before, 4, [draft.missionId]))).code, 409)
  assert.equal((await f.request()).activeCoverageQuantity, 10)
  assert.equal((await field(f, revise(await f.request(), 4, [draft.missionId]))).code, 200)
  assert.equal((await f.pickup('claim', { assignmentId })).code, 409)
  assert.equal((await f.request()).activeCoverageQuantity, 4)
})
test('a deadline-only revision is versioned, audited and replayable after a lost response', async () => {
  const f = await fixture(10)
  const deliverBy = new Date(Date.now() + 3600000).toISOString()
  const body = { ...revise(f.initial, 10), deliverBy }
  assert.equal((await field(f, { ...body, deliverBy: 'invalid' })).code, 400)
  const commit = f.db.transactWriteItems
  f.db.transactWriteItems = async tx => {
    await commit(tx)
    throw Error('response lost')
  }
  assert.equal((await field(f, body)).code, 503)
  f.db.transactWriteItems = commit
  assert.equal((await field(f, body)).replay, true)
  assert.equal((await f.request()).deliverBy, deliverBy)
  assert.equal((await f.request()).version, 2)
  assert.equal((await field(f)).events[0].previousDeadline, null)
})

test('zero demand, redundant cancellations and request-create retries after revision', async () => {
  const f = await fixture(10)
  const a = await f.create([six])
  const b = await f.create([four], await f.request())
  const current = await f.request()
  const ids = [a.missionId, b.missionId]
  assert.equal((await field(f, revise(current, 4, ids))).code, 400)
  assert.equal((await field(f, revise(current, 0, ids))).code, 200)
  assert.equal((await f.request()).requestedQuantity, 0)
  const replay = await f.call('POST /requests', { siteId: site, requestedQuantity: 10, clientRequestId: site })
  assert.equal(replay.replay, true)
  assert.equal(replay.request.requestedQuantity, 0)
})

test('keeping a count records the coordinator reason without releasing a bag', async () => {
  const f = await fixture(10)
  await f.create([six, four])
  await field(f, report(4))
  const [latest] = (await field(f)).observations
  const before = await f.request()
  const body = { action: 'keep', reason: 'Awaiting recount', siteId: site, observationId: latest.id,
    requestId: before.requestId, expectedRequestVersion: before.version, clientRequestId: 'keep' }
  assert.equal((await field(f, body, 'alice')).code, 403)
  assert.equal((await field(f, body)).code, 200)
  assert.deepEqual(await f.request(), { ...before, version: before.version + 1 })
  assert.ok((await field(f)).events.some(e => e.text.includes('Awaiting recount')))
})

async function collectedFixture(legacy = false) {
  const f = await fixture(10)
  const draft = legacy
    ? await f.call('POST /missions', { destination: 'park', requirement: 6, taskIds: [six] })
    : await f.create([six, four])
  await f.approve(draft.missionId)
  const { assignmentId, labelCode } = (await f.offers())[0]
  const { claimId } = await f.pickup('claim', { assignmentId })
  const body = { assignmentId, claimId, labelCode }
  const collect = () => f.pickup('complete', { assignmentId, claimId })
  return { ...f, draft, body, collect, deliver: () => f.pickup('deliver', body) }
}

test('a printed label alone, another volunteer or stale generations cannot report handoff', async () => {
  const f = await collectedFixture()
  assert.equal((await f.deliver()).code, 409)
  assert.equal((await f.pickup('arrive', f.body)).code, 409)
  await f.collect()
  const route = 'POST /pickups/{taskId}/deliver'
  assert.equal((await f.call(route, f.body, { taskId: six }, 'bob')).code, 409)
  assert.equal((await f.call(route, f.body, { taskId: six }, '')).code, 401)
  assert.equal((await f.pickup('deliver', { labelCode: f.body.labelCode })).code, 400)
  for (const bad of [{ claimId: 'old' }, { assignmentId: 'old' }, { labelCode: 'ZZZZZZZZ' },
    { labelCode: f.body.labelCode === '00000000' ? '11111111' : '00000000' }, { blankets: 10 }, { destination: 'other' }]) {
    assert.ok([400, 409].includes((await f.pickup('deliver', { ...f.body, ...bad })).code))
  }
  assert.equal((await f.request()).deliveredQuantity, 0)
  assert.equal((await f.offers())[0].state, 'PICKED_UP')
})

test('arrival keeps custody, racing handoffs credit exactly once and preserve the sibling bag', async () => {
  const f = await collectedFixture()
  await f.collect()
  const prior = await f.request()
  const sibling = (await f.offers())[1]
  assert.equal((await f.pickup('arrive', f.body)).code, 200)
  assert.equal((await f.pickup('arrive', f.body)).code, 409)
  assert.equal((await f.offers())[0].state, 'PICKED_UP')
  assert.deepEqual(await f.request(), prior)
  const results = await Promise.all([f.deliver(), f.deliver()])
  assert.deepEqual(results.map(r => r.code).sort(), [200, 409])
  assert.equal((await f.deliver()).code, 409)
  assert.equal((await f.cancel(f.draft.missionId)).code, 409)
  const [done, unchanged] = await f.offers()
  assert.deepEqual(unchanged, sibling)
  assert.equal(done.state, 'DELIVERED')
  assert.ok(Date.parse(done.deliveredAt) >= Date.parse(done.arrivedAt))
  const after = await f.request()
  assert.deepEqual(after, { ...prior, activeCoverageQuantity: 4, deliveredQuantity: 6,
    outstandingQuantity: 4, version: prior.version + 1 })
  const missions = await f.missions()
  const ledger = deriveAwsFourStateLedger(missions)
  assert.deepEqual([ledger.free, ledger.reserved, ledger.withVolunteers, ledger.delivered, ledger.knownTotal], [8, 4, 0, 6, 18])
  assert.equal(ledger.details.delivered[0].deliveredBy, 'alice')
  assert.equal(adjustment(after, missions, 10, []).reserved, 4)
  const events = (await field(f)).events.filter(e => e.action === 'deliver')
  assert.equal(events.length, 1)
  assert.deepEqual([events[0].siteId, events[0].actor, events[0].quantity, events[0].at],
    [site, 'alice', 6, Date.parse(done.deliveredAt)])
})

test('failed handoff transactions leave custody, balances and activity unchanged', async () => {
  for (const failure of ['version', 'destination', 'transaction']) {
    const f = await collectedFixture()
    await f.collect()
    const events = (await field(f)).events
    if (failure === 'transaction') f.db.transactWriteItems = async () => { throw Error('unavailable') }
    else beforeCommit(f.db, async () => {
      if (failure === 'version') return f.changeRequest({ version: { N: '77' } })
      await f.db.updateItem({ TableName: 'missions', Key: { missionId: { S: f.draft.missionId } },
        UpdateExpression: 'SET destination = :other', ExpressionAttributeValues: { ':other': { S: 'Changed' } } })
    })
    assert.equal((await f.deliver()).code, failure === 'transaction' ? 503 : 409)
    const { Item } = await f.db.getItem({ TableName: 'bundles', Key: { bundleId: { S: tasks[0].bundleId } } })
    assert.equal(Item.state.S, 'PICKED_UP')
    assert.equal(Item.deliveredAt, undefined)
    assert.equal((await f.request()).activeCoverageQuantity, 10)
    assert.equal((await f.request()).deliveredQuantity, 0)
    assert.deepEqual((await field(f)).events, events)
  }
})

test('legacy named mission handoff does not credit an unrelated site', async () => {
  const f = await collectedFixture(true)
  await f.collect()
  const result = await f.deliver()
  assert.equal(result.code, 200)
  assert.equal(result.destination, 'park')
  assert.deepEqual(await f.request(), f.initial)
  assert.equal((await f.missions()).inventory[0].delivered, 6)
  assert.equal((await f.deliver()).code, 409)
})
