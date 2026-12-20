import { createFakeDb } from './fakeDynamo.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { env } from 'node:process'
import { resolve } from 'node:path'
import { createHandler } from '../backend/service.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'

const table = 'local-bundles'
const client = 'test-client'
const list = 'GET /pickups'
const claim = 'POST /pickups/{taskId}/claim'

// Emulate Gateway's trusted event, not a browser-supplied identity field.
function event(sub, routeKey = claim, taskId = 'pick-001') {
  const claims = { token_use: 'access', client_id: client, sub }
  const body = routeKey === claim ? JSON.stringify({ assignmentId: 'mission-test' }) : undefined
  return { routeKey, body, pathParameters: { taskId }, requestContext: { authorizer: { jwt: { claims } } } }
}

function approvedItem(task) {
  return { ...seedItem(task), missionId: { S: 'mission-test' }, missionState: { S: 'APPROVED' } }
}

// Optional second pass with real SDK serialization and DynamoDB expression parsing.
// Explicit loopback endpoint and dummy credentials prevent any AWS fallback.
async function fixture(t, items = tasks.map(approvedItem)) {
  if (!env.PICKUP_TEST_MODULES) {
    const db = createFakeDb()
    db.createTable(table, 'bundleId')
    for (const Item of items) await db.putItem({ TableName: table, Item })
    return createHandler(db, table, client)
  }
  const load = createRequire(resolve(env.PICKUP_TEST_MODULES, 'package.json'))
  const server = load('dynalite')({ createTableMs: 0 })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const { DynamoDB, waitUntilTableExists } = load('@aws-sdk/client-dynamodb')
  const db = new DynamoDB({
    endpoint: 'http://127.0.0.1:' + server.address().port, region: 'ap-southeast-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  t.after(() => {
    db.destroy()
    server.close()
  })
  await db.createTable({
    TableName: table,
    AttributeDefinitions: [{ AttributeName: 'bundleId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'bundleId', KeyType: 'HASH' }],
    ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
  })
  await waitUntilTableExists({ client: db, maxWaitTime: 5, minDelay: 1, maxDelay: 2 }, { TableName: table })
  for (const Item of items) await db.putItem({ TableName: table, Item })
  return createHandler(db, table, client)
}

test('read is non-mutating and reports two points and three distinct bundles', async t => {
  const run = await fixture(t)
  const first = await run(event('alice', list))
  assert.equal(first.statusCode, 200)
  assert.deepEqual(first, await run(event('alice', list)))
  const data = JSON.parse(first.body)
  assert.deepEqual(data.collectionPoints.map(p => p.available), [10, 8])
  assert.equal(new Set(data.pickups.map(p => p.bundleId)).size, 3)
  assert.equal(new Set(data.pickups.map(p => p.taskId)).size, 3)
})

test('competing claims give one winner, hide owner, and remove exactly one bundle', async t => {
  const run = await fixture(t)
  const ids = ['alice', 'bob', 'celia']
  const results = await Promise.all(ids.map(id => run(event(id))))
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409, 409])
  const winner = ids[results.findIndex(r => r.statusCode === 200)]
  for (const id of ids) {
    const { body } = await run(event(id, list))
    assert.ok(!body.includes(winner))
    const data = JSON.parse(body)
    assert.equal(data.pickups[0].mine, id === winner)
    assert.deepEqual(data.collectionPoints.map(p => p.available), [4, 8])
  }
})

test('concurrent duplicates and later retry are idempotent', async t => {
  const run = await fixture(t)
  const results = await Promise.all([1, 2, 3].map(() => run(event('alice'))))
  assert.ok(results.every(r => r.statusCode === 200))
  assert.equal(results.filter(r => !JSON.parse(r.body).replay).length, 1)
  assert.equal(JSON.parse((await run(event('alice'))).body).replay, true)
  assert.equal(JSON.parse((await run(event('alice', list))).body).collectionPoints[0].available, 4)
})

test('picked-up bundles cannot be reclaimed even by original volunteer', async t => {
  const items = tasks.map(approvedItem)
  items[0].state.S = 'PICKED_UP'
  items[0].owner = { S: 'alice' }
  const run = await fixture(t, items)
  for (const id of ['alice', 'bob']) assert.equal((await run(event(id))).statusCode, 409)
  assert.equal(JSON.parse((await run(event('alice', list))).body).pickups[0].state, 'PICKED_UP')
})

test('reject absent identity, wrong client, ID tokens, body overrides and unknown tasks', async t => {
  const run = await fixture(t)
  for (const routeKey of [list, claim]) {
    assert.equal((await run({ routeKey })).statusCode, 401)
    for (const patch of [{ client_id: 'other' }, { token_use: 'id' }, { sub: '' }]) {
      const request = event('bob', routeKey)
      Object.assign(request.requestContext.authorizer.jwt.claims, patch)
      assert.equal((await run(request)).statusCode, 401)
    }
  }
  assert.equal((await run({ ...event('alice'), body: '{"sub":"bob"}' })).statusCode, 400)
  assert.equal((await run(event('alice', claim, 'missing'))).statusCode, 404)
  assert.equal((await run(event('bob'))).statusCode, 200)
})

test('inconsistent catalog and missing stock fail closed', async t => {
  const item = seedItem(tasks[0])
  item.taskId.S = 'wrong'
  const run = await fixture(t, [item])
  assert.equal((await run(event('alice'))).statusCode, 503)
  assert.equal((await run(event('alice', claim, 'pick-002'))).statusCode, 503)
  assert.equal((await run(event('alice', list))).statusCode, 503)
})

test('unassigned and draft stock stays visible but only approved stock is claimable', async t => {
  const draft = approvedItem(tasks[1])
  draft.missionState.S = 'DRAFT'
  const run = await fixture(t, [seedItem(tasks[0]), draft, approvedItem(tasks[2])])
  const before = await run(event('alice', list))
  const data = JSON.parse(before.body)
  assert.deepEqual(data.collectionPoints.map(p => p.available), [0, 8])
  assert.deepEqual(data.pickups.map(p => p.missionState), [null, 'DRAFT', 'APPROVED'])
  for (const taskId of ['pick-001', 'pick-002']) {
    assert.equal((await run(event('alice', claim, taskId))).statusCode, 409)
  }
  assert.deepEqual(await run(event('alice', list)), before)
  assert.equal((await run(event('alice', claim, 'pick-003'))).statusCode, 200)
})

test('an approved phase alone cannot authorize a claim without a mission ID', async t => {
  const item = approvedItem(tasks[0])
  delete item.missionId
  const run = await fixture(t, [item])
  assert.equal((await run(event('alice'))).statusCode, 503)
})

test('legacy approved stock uses its exact mission once and rotates on release', async t => {
  const run = await fixture(t)
  const view = async () => JSON.parse((await run(event('alice', list))).body).pickups[0]
  const post = (action, body) => run({
    ...event('alice', 'POST /pickups/{taskId}/' + action), body: JSON.stringify(body),
  })
  const initial = await view()
  assert.equal(initial.assignmentId, 'mission-test')
  assert.equal((await post('claim', { assignmentId: 'different' })).statusCode, 409)
  const first = JSON.parse((await run(event('alice'))).body)
  assert.ok(first.claimId)
  assert.equal((await post('release', {
    assignmentId: initial.assignmentId, claimId: first.claimId, reason: 'OTHER',
  })).statusCode, 200)
  const fresh = await view()
  assert.notEqual(fresh.assignmentId, initial.assignmentId)
  assert.ok(!('claimId' in fresh))
  assert.equal((await run(event('alice'))).statusCode, 409)
  const { assignmentId } = fresh
  const next = JSON.parse((await post('claim', { assignmentId })).body)
  assert.notEqual(next.claimId, first.claimId)
  assert.equal((await post('complete', { assignmentId, claimId: first.claimId })).statusCode, 409)
  assert.equal((await post('complete', { assignmentId, claimId: next.claimId })).statusCode, 200)
  assert.equal((await view()).state, 'PICKED_UP')
})

test('legacy claims with no claim generation remain owned and read-only', async t => {
  const items = tasks.map(approvedItem)
  items[0].state.S = 'CLAIMED'
  items[0].owner = { S: 'alice' }
  const run = await fixture(t, items)
  const before = await run(event('alice', list))
  const task = JSON.parse(before.body).pickups[0]
  assert.equal(task.mine, true)
  assert.ok(!('claimId' in task))
  assert.equal((await run(event('alice'))).statusCode, 409)
  for (const action of ['complete', 'release']) {
    const body = { assignmentId: task.assignmentId, claimId: 'unknown' }
    if (action === 'release') body.reason = 'OTHER'
    const result = await run({ ...event('alice', 'POST /pickups/{taskId}/' + action), body: JSON.stringify(body) })
    assert.equal(result.statusCode, 409)
  }
  assert.deepEqual(await run(event('alice', list)), before)
})

import { regionalTasks } from '../backend/places.mjs'
test('city-assigned volunteers cannot list or claim missions in another city while keeping existing owned custody', async () => {
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  const [delhiTask] = regionalTasks.filter(t => t.cityId === 'delhi')
  const [mumbaiTask] = regionalTasks.filter(t => t.cityId === 'mumbai')
  for (const t of tasks) await db.putItem({ TableName: 'bundles', Item: seedItem(t) })
  for (const t of [delhiTask, mumbaiTask]) {
    await db.putItem({
      TableName: 'bundles',
      Item: {
        ...seedItem(t),
        cityId: { S: t.cityId }, code: { S: t.code }, demo: { BOOL: true },
        missionId: { S: 'm-' + t.cityId }, missionState: { S: 'APPROVED' }, assignmentId: { S: 'a-' + t.cityId },
      },
    })
    await db.putItem({
      TableName: 'missions',
      Item: {
        missionId: { S: 'm-' + t.cityId }, state: { S: 'APPROVED' },
        destination: { S: t.cityId === 'delhi' ? 'Kashmere Gate, Delhi' : 'Kurla, Mumbai' },
        requirement: { N: String(t.blankets) },
        tasks: { L: [{ M: { taskId: { S: t.taskId }, bundleId: { S: t.bundleId }, pointId: { S: t.pointId }, blankets: { N: String(t.blankets) } } }] },
      },
    })
  }
  const handler = createHandler(db, 'bundles', client, 'missions', 'coordinators', 'relief')
  const call = (sub, group, routeKey, taskId, body) => handler({
    routeKey,
    pathParameters: taskId ? { taskId } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    requestContext: { authorizer: { jwt: { claims: { token_use: 'access', client_id: client, sub, 'cognito:groups': group } } } },
  })

  // Mumbai volunteer sees ONLY Mumbai pickup, gets 403 claiming Delhi
  const mList = JSON.parse((await call('vol-a', '[mumbai-volunteers]', list)).body)
  assert.equal(mList.volunteerCity, 'mumbai')
  assert.deepEqual(mList.pickups.filter(p => p.missionState === 'APPROVED').map(p => p.taskId), [mumbaiTask.taskId])
  const crossClaim = await call('vol-a', '[mumbai-volunteers]', claim, delhiTask.taskId, { assignmentId: 'a-delhi' })
  assert.equal(crossClaim.statusCode, 403)
  assert.equal((await call('vol-a', '[mumbai-volunteers]', claim, mumbaiTask.taskId, { assignmentId: 'a-mumbai' })).statusCode, 200)

  // Delhi volunteer cannot claim Mumbai, gets 403 proposing Mumbai site, gets 403 claiming already-owned Delhi too
  assert.equal((await call('vol-b', '[delhi-volunteers]', claim, mumbaiTask.taskId, { assignmentId: 'a-mumbai' })).statusCode, 403)
  const crossField = await call('vol-b', '[delhi-volunteers]', 'POST /field', undefined, {
    action: 'observe', siteId: 'mumbai-kurla', clientRequestId: 'c1', peopleLacking: 5, exposure: 'Outdoors', ageBands: { unknown: true }, notes: '',
  })
  assert.equal(crossField.statusCode, 403)

  // Even if vol-b previously claimed a Mumbai item before city group assignment, mine items stay visible
  await db.putItem({
    TableName: 'bundles',
    Item: {
      ...seedItem(mumbaiTask),
      cityId: { S: 'mumbai' }, code: { S: mumbaiTask.code }, demo: { BOOL: true },
      state: { S: 'PICKED_UP' }, owner: { S: 'vol-b' }, claimId: { S: 'c-old' }, assignmentId: { S: 'a-mumbai' },
      missionId: { S: 'm-mumbai' }, missionState: { S: 'APPROVED' }, pickedUpAt: { S: new Date().toISOString() },
    },
  })
  const dList = JSON.parse((await call('vol-b', '[delhi-volunteers]', list)).body)
  assert.equal(dList.volunteerCity, 'delhi')
  assert.ok(dList.pickups.some(p => p.taskId === mumbaiTask.taskId && p.mine && p.state === 'PICKED_UP'))
  assert.ok(dList.pickups.some(p => p.taskId === delhiTask.taskId && p.state === 'AVAILABLE'))

  // P0 fail-closed regression checks: no assignment, both city groups, invalid claims, forged query/body, coordinator intact
  for (const [label, extraClaims] of [
    ['no assignment', {}],
    ['both city groups', { 'cognito:groups': '[mumbai-volunteers delhi-volunteers]' }],
    ['invalid city group', { 'cognito:groups': '[kolkata-volunteers]' }],
    ['invalid custom:city', { 'custom:city': 'chennai' }],
    ['conflicting group and custom:city', { 'cognito:groups': '[mumbai-volunteers]', 'custom:city': 'delhi' }],
  ]) {
    const invoke = (routeKey, taskId, body, qs) => handler({
      routeKey,
      pathParameters: taskId ? { taskId } : undefined,
      queryStringParameters: qs,
      body: body ? JSON.stringify(body) : undefined,
      requestContext: { authorizer: { jwt: { claims: { token_use: 'access', client_id: client, sub: 'vol-x', ...extraClaims } } } },
    })
    const l = JSON.parse((await invoke(list, undefined, undefined, { city: 'mumbai', cityId: 'mumbai' })).body)
    assert.equal(l.volunteerCity, undefined, label)
    assert.equal(l.pickups.filter(p => !p.mine).length, 0, label)
    assert.equal((await invoke(claim, mumbaiTask.taskId, { assignmentId: 'a-mumbai' })).statusCode, 403, label)
    assert.equal((await invoke(claim, delhiTask.taskId, { assignmentId: 'a-delhi' })).statusCode, 403, label)
    assert.equal((await invoke('POST /field', undefined, {
      action: 'observe', siteId: 'mumbai-kurla', clientRequestId: 'c2', peopleLacking: 2, exposure: 'Outdoors', ageBands: { unknown: true }, notes: '',
    })).statusCode, 403, label)
  }

  // Existing legitimate owner can still access & complete custody even if city group is absent
  const ownerList = JSON.parse((await handler({
    routeKey: list,
    requestContext: { authorizer: { jwt: { claims: { token_use: 'access', client_id: client, sub: 'vol-b' } } } },
  })).body)
  assert.deepEqual(ownerList.pickups.filter(p => p.mine).map(p => p.taskId), [mumbaiTask.taskId])
  assert.equal(ownerList.pickups.filter(p => !p.mine).length, 0)

  // Coordinator remains unrestricted across both cities
  const coordList = JSON.parse((await call('coord-1', '[coordinators]', list)).body)
  assert.ok(coordList.pickups.some(p => p.taskId === delhiTask.taskId))
  assert.equal((await call('coord-1', '[coordinators]', 'GET /missions')).statusCode, 200)
})
