import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../backend/service.mjs'
import { missionRequest, pickupRequest } from '../src/pickupClient.js'
import { createFakeDb } from './fakeDynamo.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'

const bundleTable = 'recovery-bundles'
const missionTable = 'recovery-missions'
const client = 'recovery-client'
const group = 'coordinators'

function evt(sub, routeKey, { taskId = 'pick-001', missionId, body, coordinator = false } = {}) {
  return {
    routeKey, pathParameters: { taskId, missionId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    requestContext: { authorizer: { jwt: { claims: {
      sub, token_use: 'access', client_id: client,
      ...(coordinator ? { 'cognito:groups': '[coordinators]' } : {}),
    } } } },
  }
}
function make() {
  const db = createFakeDb()
  db.createTable(bundleTable, 'bundleId')
  db.createTable(missionTable, 'missionId')
  for (const task of tasks) db.putItem({ TableName: bundleTable, Item: seedItem(task) })
  const run = createHandler(db, bundleTable, client, missionTable, group)
  const send = async (sub, route, options) => {
    const response = await run(evt(sub, route, options))
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const create = async (tasksSelected = ['pick-001', 'pick-002']) => send('coord', 'POST /missions', {
    coordinator: true, body: { destination: 'Railway Night Shelter', requirement: 10, taskIds: tasksSelected },
  })
  const approve = async id => send('coord', 'POST /missions/{missionId}/approve', { coordinator: true, missionId: id })
  const cancel = async id => send('coord', 'POST /missions/{missionId}/cancel', { coordinator: true, missionId: id })
  const offer = async (owner, taskId = 'pick-001') =>
    (await send(owner, 'GET /pickups')).body.pickups.find(task => task.taskId === taskId)
  const claims = new Map()
  const claim = async (owner, taskId = 'pick-001') => {
    const assignmentId = (await offer(owner, taskId)).assignmentId ?? 'unavailable'
    const result = await send(owner, 'POST /pickups/{taskId}/claim', { taskId, body: { assignmentId } })
    if (result.status === 200) claims.set(owner + taskId, { assignmentId, claimId: result.body.claimId })
    return result
  }
  const identity = (owner, taskId) => claims.get(owner + taskId) ??
    { assignmentId: 'unavailable', claimId: 'unknown' }
  const release = (owner, taskId = 'pick-001', reason = 'UNAVAILABLE') =>
    send(owner, 'POST /pickups/{taskId}/release', { taskId, body: { ...identity(owner, taskId), reason } })
  const collect = (owner, taskId = 'pick-001') =>
    send(owner, 'POST /pickups/{taskId}/complete', { taskId, body: identity(owner, taskId) })
  return { db, run, send, offer, create, approve, cancel, claim, release, collect }
}

test('cancel an approved unclaimed mission and reuse all stock without resetting records', async () => {
  const f = make()
  const { body: mission } = await f.create(['pick-001', 'pick-002', 'pick-003'])
  assert.equal(mission.state, 'DRAFT')
  assert.equal((await f.approve(mission.missionId)).status, 200)
  assert.equal((await f.cancel(mission.missionId)).status, 200)
  const repeated = await f.cancel(mission.missionId)
  assert.equal(repeated.status, 200)
  assert.equal(repeated.body.replay, true)
  const list = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(list.status, 200)
  assert.equal(list.body.missions[0].state, 'CANCELLED')
  assert.equal(list.body.missions[0].progress.committed, 0)
  assert.deepEqual(list.body.inventory.map(point => point.available), [10, 8])
  assert.equal((await f.approve(mission.missionId)).status, 409)
  const replacement = await f.create()
  assert.equal(replacement.status, 201)
})

test('draft cancellation releases reserved stock, and volunteers cannot cancel missions', async () => {
  const f = make()
  const { body: mission } = await f.create()
  const unauthorized = await f.send('alice', 'POST /missions/{missionId}/cancel', { missionId: mission.missionId })
  assert.equal(unauthorized.status, 403)
  assert.equal((await f.cancel(mission.missionId)).status, 200)
  const list = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.deepEqual(list.body.inventory.map(point => point.available), [10, 8])
})

test('disruption: volunteer releases safely, another claims, and only new owner confirms collection', async () => {
  const f = make()
  const { body: mission } = await f.create()
  await f.approve(mission.missionId)
  assert.equal((await f.claim('alice')).status, 200)
  const cantReleaseOthers = await f.release('bob')
  assert.equal(cantReleaseOthers.status, 409)
  const invalid = await f.release('alice', 'pick-001', 'A FREE TEXT COMMENT')
  assert.equal(invalid.status, 400)
  assert.equal((await f.release('alice')).status, 200)
  assert.equal((await f.release('alice')).status, 409)
  const coord = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(coord.body.missions[0].tasks[0].recoveryReason, 'UNAVAILABLE')
  assert.equal(coord.body.missions[0].tasks[0].state, 'AVAILABLE')
  const pickups = await f.send('bob', 'GET /pickups')
  assert.equal(pickups.body.pickups[0].recoveryReason, 'UNAVAILABLE')
  assert.equal(pickups.body.pickups[0].destination, 'Railway Night Shelter')
  assert.equal((await f.claim('bob')).status, 200)
  assert.equal((await f.collect('alice')).status, 409)
  assert.equal((await f.collect('bob')).status, 200)
  const replay = await f.collect('bob')
  assert.equal(replay.status, 200)
  assert.equal(replay.body.replay, true)
  assert.equal((await f.release('bob')).status, 409)
  assert.equal((await f.claim('alice')).status, 409)
  const after = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(after.body.missions[0].progress.pickedUp, 1)
  assert.deepEqual(after.body.inventory.map(p => p.pickedUp), [6, 0])
})

test('approved mission cannot be cancelled if anyone has claimed or collected stock', async () => {
  const f = make()
  const { body: mission } = await f.create()
  await f.approve(mission.missionId)
  await f.claim('alice')
  assert.equal((await f.cancel(mission.missionId)).status, 409)
  const after = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(after.body.missions[0].state, 'APPROVED')
  assert.equal(after.body.inventory[0].claimed, 6)
  await f.collect('alice')
  assert.equal((await f.cancel(mission.missionId)).status, 409)
})

test('unassigned and draft stock cannot be released or falsely confirmed collected', async () => {
  const f = make()
  assert.equal((await f.release('alice')).status, 409)
  assert.equal((await f.collect('alice')).status, 409)
  const { body: mission } = await f.create()
  assert.equal((await f.claim('alice')).status, 409)
  assert.equal((await f.release('alice')).status, 409)
  assert.equal((await f.collect('alice')).status, 409)
  assert.equal((await f.approve(mission.missionId)).status, 200)
  assert.equal((await f.claim('alice')).status, 200)
})

test('competing claim during cancellation causes atomic conflict and preserves commitment', async () => {
  const f = make()
  const { body: mission } = await f.create()
  await f.approve(mission.missionId)
  const original = f.db.transactWriteItems.bind(f.db)
  let injected = false
  f.db.transactWriteItems = async request => {
    if (!injected) {
      injected = true
      // Another volunteer claims stock after coordinator reads but before
      // DynamoDB evaluates the cancellation transaction.
      assert.equal((await f.claim('bob')).status, 200)
    }
    return original(request)
  }
  const cancelled = await f.cancel(mission.missionId)
  assert.equal(cancelled.status, 409)
  const view = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(view.body.missions[0].state, 'APPROVED')
  assert.equal(view.body.inventory[0].claimed, 6)
  assert.equal(view.body.inventory[0].approved, 4)
})

test('a returned pickup can be cancelled as a mission, freeing stock without phantom ownership', async () => {
  const f = make()
  const { body: mission } = await f.create()
  await f.approve(mission.missionId)
  await f.claim('alice')
  await f.release('alice', 'pick-001', 'OTHER')
  assert.equal((await f.cancel(mission.missionId)).status, 200)
  const view = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.deepEqual(view.body.inventory.map(p => p.available), [10, 8])
  const pickups = await f.send('alice', 'GET /pickups')
  assert.equal(pickups.body.pickups[0].recoveryReason, null)
  assert.equal((await f.claim('alice')).status, 409)
  assert.equal((await f.release('alice')).status, 409)
  assert.equal((await f.collect('alice')).status, 409)
  const again = await f.create()
  assert.equal(again.status, 201)
})

test('partial claim blocks mission cancellation and preserves unclaimed sibling bundles', async () => {
  const f = make()
  const { body: mission } = await f.create(['pick-001', 'pick-002'])
  await f.approve(mission.missionId)
  assert.equal((await f.claim('alice', 'pick-001')).status, 200)
  const cancelRes = await f.cancel(mission.missionId)
  assert.equal(cancelRes.status, 409)
  const view = await f.send('coord', 'GET /missions', { coordinator: true })
  assert.equal(view.body.missions[0].state, 'APPROVED')
  assert.equal(view.body.inventory[0].claimed, 6)
  assert.equal(view.body.inventory[0].approved, 4)
  // Unclaimed sibling pick-002 remains claimable by another volunteer.
  assert.equal((await f.claim('bob', 'pick-002')).status, 200)
})

test('release and complete fail closed (503) on corrupted inventory and validate request shapes', async () => {
  const f = make()
  const { body: mission } = await f.create()
  await f.approve(mission.missionId)
  await f.claim('alice')
  assert.equal((await f.send('alice', 'POST /pickups/{taskId}/complete', { taskId: 'pick-001', body: { extra: true } })).status, 400)
  assert.equal((await f.send('coord', 'POST /missions/{missionId}/cancel', { coordinator: true, missionId: mission.missionId, body: { force: true } })).status, 400)

  const corrupted = seedItem(tasks[0])
  corrupted.taskId.S = 'wrong-task'
  await f.db.putItem({ TableName: bundleTable, Item: corrupted })
  assert.equal((await f.release('alice')).status, 503)
  assert.equal((await f.collect('alice')).status, 503)
})

test('pickupRequest and missionRequest support release, complete, and cancel endpoints', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, ...init })
    return { ok: true, status: 200, async json() { return { ok: true } } }
  }

  const task = { taskId: 'pick-001', assignmentId: 'offer-a', claimId: 'claim-a', mine: true }
  await pickupRequest('tok', task, 'release', 'DELAYED', fakeFetch)
  await pickupRequest('tok', task, 'complete', undefined, fakeFetch)
  await missionRequest('tok', '/mission-1/cancel', undefined, undefined, fakeFetch)
  await assert.rejects(() => pickupRequest('tok', 'pick-001', 'unknown', undefined, fakeFetch), /Unknown pickup action/)

  assert.equal(calls[0].method, 'POST')
  assert.match(calls[0].url, /\/pickups\/pick-001\/release$/)
  assert.equal(calls[0].headers['content-type'], 'application/json')

  assert.equal(calls[1].method, 'POST')
  assert.match(calls[1].url, /\/pickups\/pick-001\/complete$/)
  const ids = { assignmentId: 'offer-a', claimId: 'claim-a' }
  assert.deepEqual(JSON.parse(calls[0].body), { ...ids, reason: 'DELAYED' })
  assert.deepEqual(JSON.parse(calls[1].body), ids)
  await pickupRequest('tok', task, 'claim', undefined, fakeFetch)
  assert.deepEqual(JSON.parse(calls[3].body), { assignmentId: 'offer-a' })
  await assert.rejects(() => pickupRequest('tok', { taskId: 'pick-001' }, 'claim', undefined, fakeFetch), /Refresh/)

  assert.equal(calls[2].method, 'POST')
  assert.match(calls[2].url, /\/missions\/mission-1\/cancel$/)
  assert.equal(calls[2].body, undefined)
})

test('a prepared claim cannot follow the same bundle into another approved mission', async () => {
  const f = make()
  const first = (await f.create()).body
  await f.approve(first.missionId)
  const { assignmentId } = await f.offer('alice')
  assert.ok(assignmentId)
  assert.equal((await f.cancel(first.missionId)).status, 200)
  const next = (await f.create()).body
  await f.approve(next.missionId)
  const before = await f.offer('alice')
  assert.notEqual(before.assignmentId, assignmentId)
  const stale = await f.send('alice', 'POST /pickups/{taskId}/claim', { body: { assignmentId } })
  assert.equal(stale.status, 409)
  assert.deepEqual(await f.offer('alice'), before)
  assert.equal((await f.claim('bob')).status, 200)
})

test('old claim, release and collection cannot affect a later claim by the same owner', async () => {
  const f = make()
  await f.approve((await f.create()).body.missionId)
  const first = await f.claim('alice')
  const { assignmentId, claimId } = first.body
  assert.ok(claimId)
  const old = { assignmentId, claimId }
  const retry = await f.claim('alice')
  assert.equal(retry.body.replay, true)
  assert.equal(retry.body.claimId, claimId)
  assert.equal((await f.release('alice')).status, 200)
  const claimAgain = () => f.send('alice', 'POST /pickups/{taskId}/claim', { body: { assignmentId } })
  assert.equal((await claimAgain()).status, 409)
  const second = await f.claim('alice')
  assert.equal(second.body.replay, false)
  assert.notEqual(second.body.claimId, claimId)
  assert.notEqual(second.body.assignmentId, assignmentId)
  assert.equal((await claimAgain()).status, 409)
  const current = await f.offer('alice')
  assert.equal(current.claimId, second.body.claimId)
  const complete = body => f.send('alice', 'POST /pickups/{taskId}/complete', { body })
  for (const body of [old, { ...old, assignmentId: current.assignmentId }, { ...old, claimId: current.claimId }]) {
    const release = await f.send('alice', 'POST /pickups/{taskId}/release', { body: { ...body, reason: 'DELAYED' } })
    assert.equal(release.status, 409)
    assert.equal((await complete(body)).status, 409)
  }
  assert.deepEqual(await f.offer('alice'), current)
  assert.equal((await f.collect('alice')).body.replay, false)
  assert.equal((await complete(old)).status, 409)
  assert.equal((await f.collect('alice')).body.replay, true)
  assert.equal((await f.offer('alice')).state, 'PICKED_UP')
})

test('one winner per offer, claim identity stays private and never substitutes for ownership', async () => {
  const f = make()
  await f.approve((await f.create()).body.missionId)
  const { assignmentId } = await f.offer('alice')
  const users = ['alice', 'bob']
  const results = await Promise.all(users.map(user =>
    f.send(user, 'POST /pickups/{taskId}/claim', { body: { assignmentId } })))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const index = results.findIndex(r => r.status === 200)
  const { claimId } = results[index].body
  const other = users[1 - index]
  assert.equal((await f.offer(users[index])).claimId, claimId)
  assert.ok(!('claimId' in await f.offer(other)))
  assert.ok(!('claimId' in results[1 - index].body))
  const body = { assignmentId, claimId }
  assert.equal((await f.send(other, 'POST /pickups/{taskId}/release', { body: { ...body, reason: 'OTHER' } })).status, 409)
  assert.equal((await f.send(other, 'POST /pickups/{taskId}/complete', { body })).status, 409)
  assert.equal((await f.offer(users[index])).claimId, claimId)
})

test('missing, blank or malformed generations never authorize a pickup action', async () => {
  const f = make()
  await f.approve((await f.create()).body.missionId)
  for (const body of [undefined, {}, { assignmentId: '' }, { assignmentId: ' ' }, { assignmentId: 1 }]) {
    assert.equal((await f.send('alice', 'POST /pickups/{taskId}/claim', { body })).status, 400)
  }
  const { assignmentId, claimId } = (await f.claim('alice')).body
  for (const body of [{ assignmentId }, { claimId }, { assignmentId, claimId: ' ' }, { assignmentId: '', claimId }]) {
    assert.equal((await f.send('alice', 'POST /pickups/{taskId}/release', { body: { ...body, reason: 'OTHER' } })).status, 400)
    assert.equal((await f.send('alice', 'POST /pickups/{taskId}/complete', { body })).status, 400)
  }
  assert.equal((await f.offer('alice')).claimId, claimId)
})
