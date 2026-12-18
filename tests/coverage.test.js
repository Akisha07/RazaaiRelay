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
