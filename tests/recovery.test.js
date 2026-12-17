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
  const claim = (owner, taskId = 'pick-001') => send(owner, 'POST /pickups/{taskId}/claim', { taskId })
  const release = (owner, taskId = 'pick-001', reason = 'UNAVAILABLE') =>
    send(owner, 'POST /pickups/{taskId}/release', { taskId, body: { reason } })
  const collect = (owner, taskId = 'pick-001') => send(owner, 'POST /pickups/{taskId}/complete', { taskId })
  return { db, run, send, create, approve, cancel, claim, release, collect }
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

  await pickupRequest('tok', 'pick-001', 'release', { reason: 'DELAYED' }, fakeFetch)
  await pickupRequest('tok', 'pick-001', 'complete', undefined, fakeFetch)
  await missionRequest('tok', '/mission-1/cancel', undefined, undefined, fakeFetch)
  await assert.rejects(() => pickupRequest('tok', 'pick-001', 'unknown', undefined, fakeFetch), /Unknown pickup action/)

  assert.equal(calls[0].method, 'POST')
  assert.match(calls[0].url, /\/pickups\/pick-001\/release$/)
  assert.equal(calls[0].headers['content-type'], 'application/json')
  assert.equal(calls[0].body, '{"reason":"DELAYED"}')

  assert.equal(calls[1].method, 'POST')
  assert.match(calls[1].url, /\/pickups\/pick-001\/complete$/)
  assert.equal(calls[1].body, undefined)

  assert.equal(calls[2].method, 'POST')
  assert.match(calls[2].url, /\/missions\/mission-1\/cancel$/)
  assert.equal(calls[2].body, undefined)
})
