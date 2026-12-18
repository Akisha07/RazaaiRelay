import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { env } from 'node:process'
import { resolve } from 'node:path'
import { createHandler } from '../backend/service.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'
import { missionRequest } from '../src/pickupClient.js'
import { findSupplies, volunteerTasks } from '../src/operations.js'
import { createFakeDb } from './fakeDynamo.mjs'

const bundlesTable = 'local-bundles'
const missionsTable = 'local-missions'
const client = 'test-client'
const group = 'coordinators'
const list = 'GET /pickups'
const claim = 'POST /pickups/{taskId}/claim'
const missionList = 'GET /missions'
const missionCreate = 'POST /missions'
const missionApprove = 'POST /missions/{missionId}/approve'

// Emulate Gateway's trusted event, not a browser-supplied identity field.
// The coordinator group only ever arrives inside the signed token claims.
function event(sub, routeKey, { taskId = 'pick-001', missionId, body, groups } = {}) {
  const claims = { token_use: 'access', client_id: client, sub }
  if (routeKey === claim && !body) body = { assignmentId: 'unavailable' }
  if (groups) claims['cognito:groups'] = groups
  return {
    routeKey,
    pathParameters: { taskId, missionId },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    requestContext: { authorizer: { jwt: { claims } } },
  }
}

const asCoordinator = (routeKey, options = {}) => event('ananya', routeKey, { ...options, groups: ['coordinators'] })
const asVolunteer = (routeKey, options = {}) => event('alice', routeKey, options)

// Optional second pass with real SDK serialization, DynamoDB expressions and
// transactions against a loopback-compatible server. Dummy credentials and an
// explicit endpoint prevent any AWS fallback. dynalite 4.0.0 has no
// TransactWriteItems, so transaction tests probe once and fall back to the
// in-memory fake instead of returning misleading 503s.
let transactionSupport
let warned = false

async function transactionProbe(load) {
  if (transactionSupport !== undefined) return transactionSupport
  const server = load('dynalite')({ createTableMs: 0 })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const { DynamoDB } = load('@aws-sdk/client-dynamodb')
  const db = new DynamoDB({
    endpoint: 'http://127.0.0.1:' + server.address().port, region: 'ap-southeast-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  try {
    await db.createTable({
      TableName: 'probe-table',
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
    })
    await db.transactWriteItems({
      TransactItems: [{ Put: { TableName: 'probe-table', Item: { id: { S: 'probe' } } } }],
    })
    transactionSupport = true
  } catch {
    transactionSupport = false
  } finally {
    db.destroy()
    server.close()
  }
  return transactionSupport
}

async function dynaliteFixture(t, items, load) {
  const server = load('dynalite')({ createTableMs: 0 })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const { DynamoDB, waitUntilTableExists } = load('@aws-sdk/client-dynamodb')
  const db = new DynamoDB({
    endpoint: 'http://127.0.0.1:' + server.address().port, region: 'ap-southeast-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  const shutdown = () => {
    db.destroy()
    server.close()
  }
  try {
    for (const [name, key] of [[bundlesTable, 'bundleId'], [missionsTable, 'missionId']]) {
      await db.createTable({
        TableName: name,
        AttributeDefinitions: [{ AttributeName: key, AttributeType: 'S' }],
        KeySchema: [{ AttributeName: key, KeyType: 'HASH' }],
        ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
      })
      await waitUntilTableExists({ client: db, maxWaitTime: 5, minDelay: 1, maxDelay: 2 }, { TableName: name })
    }
    for (const Item of items) await db.putItem({ TableName: bundlesTable, Item })
  } catch {
    shutdown()
    return null
  }
  t.after(shutdown)
  return { db, run: createHandler(db, bundlesTable, client, missionsTable, group) }
}

async function fixture(t, items = tasks.map(seedItem), needsTransactions = true) {
  if (env.PICKUP_TEST_MODULES) {
    const load = createRequire(resolve(env.PICKUP_TEST_MODULES, 'package.json'))
    if (await transactionProbe(load) || !needsTransactions) {
      const live = await dynaliteFixture(t, items, load)
      if (live) return live
    } else if (!warned) {
      warned = true
      t.diagnostic('Emulator has no TransactWriteItems; mission transaction tests use the in-memory fake')
    }
  }
  const db = createFakeDb()
  db.createTable(bundlesTable, 'bundleId')
  db.createTable(missionsTable, 'missionId')
  for (const Item of items) await db.putItem({ TableName: bundlesTable, Item })
  return { db, run: createHandler(db, bundlesTable, client, missionsTable, group) }
}

const createMission = (destination, requirement, taskIds) =>
  asCoordinator(missionCreate, { body: { destination, requirement, taskIds } })

test('coordinator role comes from the token and cannot be self-granted', async t => {
  const { run } = await fixture(t, undefined, false)
  // A valid volunteer token is refused on every mission route.
  assert.equal((await run(asVolunteer(missionList))).statusCode, 403)
  assert.equal((await run(asVolunteer(missionCreate, { body: {} }))).statusCode, 403)
  assert.equal((await run(asVolunteer(missionApprove, { missionId: 'mission-x' }))).statusCode, 403)
  // Group-shaped data in a request body is ignored; identity is not read there.
  const smuggled = asVolunteer(missionCreate, {
    body: { destination: 'X', requirement: 1, taskIds: ['pick-001'], createdBy: 'ananya' },
  })
  assert.equal((await run(smuggled)).statusCode, 403)
  // Broken authentication is refused even when a group claim is present.
  for (const patch of [{ client_id: 'other' }, { token_use: 'id' }, { sub: '' }]) {
    const forged = asCoordinator(missionList)
    Object.assign(forged.requestContext.authorizer.jwt.claims, patch)
    assert.equal((await run(forged)).statusCode, 401)
  }
  // A signed-in coordinator is allowed, as is a string-encoded group claim.
  assert.equal((await run(asCoordinator(missionList))).statusCode, 200)
  const stringGroup = asCoordinator(missionList)
  stringGroup.requestContext.authorizer.jwt.claims['cognito:groups'] = group
  assert.equal((await run(stringGroup)).statusCode, 200)
  // Without mission configuration the routes fail closed and pickups still work.
  const unconfigured = createHandler(createFakeDbForPickups(), bundlesTable, client)
  assert.equal((await unconfigured(asCoordinator(missionList))).statusCode, 503)
  assert.equal((await unconfigured(asVolunteer(list))).statusCode, 200)
})

function createFakeDbForPickups() {
  const db = createFakeDb()
  db.createTable(bundlesTable, 'bundleId')
  for (const Item of tasks.map(seedItem)) db.putItem({ TableName: bundlesTable, Item })
  return db
}

test('coordinator creates a draft mission and only approval releases its tasks', async t => {
  const { run } = await fixture(t)
  const created = await run(createMission('Railway shelter', 10, ['pick-001', 'pick-002']))
  assert.equal(created.statusCode, 201)
  const mission = JSON.parse(created.body)
  assert.equal(mission.state, 'DRAFT')
  assert.equal(mission.createdBy, 'ananya')
  assert.equal(mission.progress.committed, 10)
  assert.deepEqual(mission.tasks.map(task => task.state), ['AVAILABLE', 'AVAILABLE'])

  // The draft reserves exactly its bundles: volunteers see them but cannot claim.
  const during = JSON.parse((await run(asVolunteer(list))).body)
  assert.deepEqual(during.collectionPoints.map(point => point.available), [0, 0])
  assert.equal(during.pickups[0].missionState, 'DRAFT')
  const blocked = await run(asVolunteer(claim))
  assert.equal(blocked.statusCode, 409)
  assert.match(JSON.parse(blocked.body).message, /reserved for a mission/)

  const approved = await run(asCoordinator(missionApprove, { missionId: mission.missionId }))
  assert.equal(approved.statusCode, 200)
  const view = JSON.parse(approved.body)
  assert.equal(view.state, 'APPROVED')
  assert.equal(view.approvedBy, 'ananya')

  // Approval hands the tasks back to volunteers as claimable stock.
  const after = JSON.parse((await run(asVolunteer(list))).body)
  assert.deepEqual(after.collectionPoints.map(point => point.available), [10, 0])
  assert.equal(after.pickups[0].missionState, 'APPROVED')
  const claimed = await run(asVolunteer(claim, { body: { assignmentId: after.pickups[0].assignmentId } }))
  assert.equal(claimed.statusCode, 200)
  assert.equal(JSON.parse(claimed.body).mine, true)
})

test('mission creation fails when inventory cannot cover the commitment', async t => {
  const { run, db } = await fixture(t, undefined, false)
  // Selected tasks must cover the blanket requirement.
  const short = await run(createMission('Depot', 12, ['pick-001', 'pick-002']))
  assert.equal(short.statusCode, 400)
  assert.match(JSON.parse(short.body).message, /cover 10 blankets/)
  const beyondStock = await run(createMission('Depot', 25, ['pick-001', 'pick-002', 'pick-003']))
  assert.equal(beyondStock.statusCode, 400)
  // A claimed bundle cannot be promised to a mission.
  await db.putItem({ TableName: bundlesTable, Item: {
    ...seedItem(tasks[0]), state: { S: 'CLAIMED' }, owner: { S: 'alice' },
  } })
  const claimed = await run(createMission('Depot', 6, ['pick-001']))
  assert.equal(claimed.statusCode, 409)
  // Malformed requests are rejected before any write.
  for (const body of [
    { destination: '', requirement: 6, taskIds: ['pick-001'] },
    { destination: 'Depot', requirement: 0, taskIds: ['pick-001'] },
    { destination: 'Depot', requirement: 1.5, taskIds: ['pick-001'] },
    { destination: 'Depot', requirement: 6, taskIds: ['pick-999'] },
    { destination: 'Depot', requirement: 6, taskIds: ['pick-001', 'pick-001'] },
    { destination: 'Depot', requirement: 6, taskIds: [] },
  ]) {
    assert.equal((await run(createMission(body.destination, body.requirement, body.taskIds))).statusCode, 400)
  }
  assert.equal((await run(asCoordinator(missionCreate))).statusCode, 400)
  // Nothing was reserved or created by the failed attempts: only the
  // volunteer's own claim moved stock.
  const pickups = JSON.parse((await run(asVolunteer(list))).body)
  assert.deepEqual(pickups.collectionPoints.map(point => point.available), [0, 0])
  assert.equal(pickups.pickups.every(task => task.missionState === null), true)
  const missions = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.equal(missions.missions.length, 0)
})

test('the same bundle can never be committed to two missions', async t => {
  const { run } = await fixture(t)
  const first = JSON.parse((await run(createMission('Shelter A', 6, ['pick-001']))).body)
  const clash = await run(createMission('Shelter B', 6, ['pick-001']))
  assert.equal(clash.statusCode, 409)
  assert.match(JSON.parse(clash.body).message, /already committed/)
  // A different bundle is still free for a second mission.
  assert.equal((await run(createMission('Shelter B', 4, ['pick-002']))).statusCode, 201)

  // Concurrent creates over the same bundle: exactly one wins.
  const race = await Promise.all([
    run(createMission('Shelter C', 8, ['pick-003'])),
    run(createMission('Shelter D', 8, ['pick-003'])),
  ])
  assert.deepEqual(race.map(response => response.statusCode).sort(), [201, 409])

  // After approval the bundle stays committed; a new mission still cannot take it.
  assert.equal((await run(asCoordinator(missionApprove, { missionId: first.missionId }))).statusCode, 200)
  assert.equal((await run(createMission('Shelter C', 6, ['pick-001']))).statusCode, 409)
  const missions = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.equal(missions.missions.length, 3)
})

test('volunteers claim an approved mission through the existing pickup route', async t => {
  const { run } = await fixture(t)
  const mission = JSON.parse((await run(createMission('Cedar shelter', 8, ['pick-003']))).body)
  // Before approval the task is reserved, not claimable.
  assert.equal((await run(asVolunteer(claim, { taskId: 'pick-003' }))).statusCode, 409)
  assert.equal((await run(asCoordinator(missionApprove, { missionId: mission.missionId }))).statusCode, 200)

  const { pickups } = JSON.parse((await run(asVolunteer(list))).body)
  const assignmentId = pickups.find(p => p.taskId === 'pick-003').assignmentId
  const offer = { taskId: 'pick-003', body: { assignmentId } }
  const won = await run(asVolunteer(claim, offer))
  assert.equal(won.statusCode, 200)
  assert.equal(JSON.parse(won.body).state, 'CLAIMED')
  assert.equal(JSON.parse(won.body).mine, true)
  // Another volunteer is refused and the pickup view never exposes identities.
  const lost = await run(event('bob', claim, offer))
  assert.equal(lost.statusCode, 409)
  const raw = await run(event('bob', list))
  assert.ok(!raw.body.includes('ananya'))
  const view = JSON.parse(raw.body)
  assert.equal(view.pickups.find(task => task.taskId === 'pick-003').mine, false)
  // The winner's retry stays idempotent.
  const replay = await run(asVolunteer(claim, offer))
  assert.equal(replay.statusCode, 200)
  assert.equal(JSON.parse(replay.body).replay, true)
})

test('existing claims and picked-up bundles are protected from missions', async t => {
  const items = tasks.map(seedItem)
  items[0].state.S = 'CLAIMED'
  items[0].owner = { S: 'alice' }
  const { run, db } = await fixture(t, items, false)
  const retry = await run(asVolunteer(claim))
  // No assignment or claim generation exists to prove a replay.
  assert.equal(retry.statusCode, 409)
  assert.equal((await run(event('bob', claim))).statusCode, 409)
  const stored = await db.getItem({ TableName: bundlesTable, Key: { bundleId: items[0].bundleId } })
  assert.deepEqual(stored.Item, items[0])
  const attempt = await run(createMission('Depot', 6, ['pick-001']))
  assert.equal(attempt.statusCode, 409)
  const pickups = JSON.parse((await run(asVolunteer(list))).body)
  assert.equal(pickups.pickups[0].state, 'CLAIMED')
  assert.equal(pickups.collectionPoints[0].available, 0)
  const missions = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.equal(missions.missions.length, 0)

  // Picked-up custody is equally unavailable to mission creation.
  const picked = seedItem(tasks[2])
  picked.state.S = 'PICKED_UP'
  picked.owner = { S: 'alice' }
  await db.putItem({ TableName: bundlesTable, Item: picked })
  const fromPickedUp = await run(createMission('Depot', 8, ['pick-003']))
  assert.equal(fromPickedUp.statusCode, 409)
  assert.equal((await run(asVolunteer(claim, { taskId: 'pick-003' }))).statusCode, 409)
})

test('approval re-validates every bundle and is idempotent', async t => {
  const { run, db } = await fixture(t)
  const mission = JSON.parse((await run(createMission('Shelter', 6, ['pick-001']))).body)

  // Simulate an out-of-band rewrite moving the reserved bundle elsewhere.
  const moved = seedItem(tasks[0])
  moved.missionId = { S: 'mission-somewhere-else' }
  moved.missionState = { S: 'DRAFT' }
  await db.putItem({ TableName: bundlesTable, Item: moved })
  const rejected = await run(asCoordinator(missionApprove, { missionId: mission.missionId }))
  assert.equal(rejected.statusCode, 409)
  let reported = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.equal(reported.missions[0].state, 'DRAFT')

  // Restore the bundle, approve, then repeat: approval never runs backwards.
  await db.putItem({ TableName: bundlesTable, Item: { ...seedItem(tasks[0]), missionId: { S: mission.missionId }, missionState: { S: 'DRAFT' } } })
  assert.equal((await run(asCoordinator(missionApprove, { missionId: mission.missionId }))).statusCode, 200)
  const replay = await run(asCoordinator(missionApprove, { missionId: mission.missionId }))
  assert.equal(replay.statusCode, 200)
  const view = JSON.parse(replay.body)
  assert.equal(view.replay, true)
  assert.equal(view.state, 'APPROVED')

  reported = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.equal(reported.missions[0].state, 'APPROVED')
  assert.equal(reported.missions[0].progress.committed, 6)
  assert.equal((await run(asCoordinator(missionApprove, { missionId: 'mission-missing' }))).statusCode, 404)
  assert.equal((await run({ ...asCoordinator(missionApprove, { missionId: mission.missionId }), body: '{"sub":"mallory"}' })).statusCode, 400)
})

test('mission progress reports claims, pickups and stock from the backend', async t => {
  const { run, db } = await fixture(t)
  const mission = JSON.parse((await run(createMission('Winter shelter', 10, ['pick-001', 'pick-002']))).body)

  let view = JSON.parse((await run(asCoordinator(missionList))).body)
  assert.deepEqual(view.missions[0].progress,
    { total: 2, available: 0, claimed: 0, pickedUp: 0, delivered: 0, committed: 10 })
  assert.equal(view.options.length, 3)
  assert.equal(view.options.find(option => option.taskId === 'pick-001').missionState, 'DRAFT')
  assert.equal((await run(asCoordinator(missionApprove, { missionId: mission.missionId }))).statusCode, 200)
  const offered = JSON.parse((await run(asVolunteer(list))).body).pickups
  assert.equal((await run(asVolunteer(claim, { body: { assignmentId: offered[0].assignmentId } }))).statusCode, 200)

  // Simulate the second package in custody.
  const done = seedItem(tasks[1])
  done.state.S = 'PICKED_UP'
  done.owner = { S: 'alice' }
  done.missionId = { S: mission.missionId }
  done.missionState = { S: 'APPROVED' }
  await db.putItem({ TableName: bundlesTable, Item: done })

  view = JSON.parse((await run(asCoordinator(missionList))).body)
  const reported = view.missions[0]
  assert.equal(reported.state, 'APPROVED')
  assert.deepEqual(reported.progress,
    { total: 2, available: 0, claimed: 2, pickedUp: 1, delivered: 0, committed: 10 })
  assert.equal(reported.tasks.find(task => task.taskId === 'pick-001').owner, 'alice')
  assert.equal(reported.tasks.find(task => task.taskId === 'pick-002').state, 'PICKED_UP')

  // Collection-point stock buckets are exclusive and sum to the total.
  const maple = view.inventory.find(point => point.id === 'cp-maple')
  assert.deepEqual(maple, {
    id: 'cp-maple', name: 'Maple Community Hall',
    total: 10, available: 0, reserved: 0, approved: 0, claimed: 6, pickedUp: 4, delivered: 0,
  })
  const cedar = view.inventory.find(point => point.id === 'cp-cedar')
  assert.deepEqual(cedar, {
    id: 'cp-cedar', name: 'Cedar Depot',
    total: 8, available: 8, reserved: 0, approved: 0, claimed: 0, pickedUp: 0, delivered: 0,
  })

  // The volunteer view agrees with the coordinator view.
  const pickups = JSON.parse((await run(asVolunteer(list))).body)
  assert.equal(pickups.collectionPoints[0].available, 0)
  assert.equal(pickups.collectionPoints[1].available, 0)
})

function cancelled(...codes) {
  return Object.assign(new Error('Transaction cancelled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map(Code => ({ Code })),
  })
}

test('transaction cancellation identifies inventory and mission state conflicts independently', async t => {
  const { run, db } = await fixture(t)
  const create = createMission('Depot', 6, ['pick-001'])
  const transact = db.transactWriteItems
  db.transactWriteItems = async () => { throw cancelled('None', 'ConditionalCheckFailed') }
  assert.equal((await run(create)).statusCode, 409)
  db.transactWriteItems = transact
  const { missionId } = JSON.parse((await run(create)).body)
  const approve = asCoordinator(missionApprove, { missionId })
  db.transactWriteItems = async () => { throw cancelled('ConditionalCheckFailed', 'None') }
  assert.equal((await run(approve)).statusCode, 409)
  assert.equal((await run(asVolunteer(claim))).statusCode, 409)
  db.transactWriteItems = transact
  assert.equal((await run(approve)).statusCode, 200)
  assert.equal(JSON.parse((await run(approve)).body).replay, true)
})

test('both transactions fail closed for non-conditional and ambiguous errors', async t => {
  const { run, db } = await fixture(t)
  const { missionId } = JSON.parse((await run(createMission('Depot', 6, ['pick-001']))).body)
  const requests = [createMission('Other', 4, ['pick-002']), asCoordinator(missionApprove, { missionId })]
  for (const error of [
    { name: 'AccessDeniedException' }, { name: 'ThrottlingException' }, { name: 'ValidationException' },
    { name: 'TransactionCanceledException' }, cancelled('None', 'ProvisionedThroughputExceeded'),
    cancelled('ValidationError', 'None'), cancelled('ConditionalCheckFailed', 'ThrottlingError'),
  ]) {
    let calls = 0
    db.transactWriteItems = async () => { calls++; throw error }
    for (const request of requests) assert.equal((await run(request)).statusCode, 503)
    assert.equal(calls, 2)
  }
})

test('parses API Gateway HTTP API bracketed cognito:groups claims safely', async t => {
  const { run } = await fixture(t, undefined, false)
  for (const groups of [
    '[coordinators]',
    '[coordinators volunteers]',
    '[volunteers, coordinators]',
    '["coordinators"]',
    'volunteers,coordinators',
  ]) {
    assert.equal((await run(event('coordinator-demo', missionList, { groups }))).statusCode, 200)
  }
  for (const groups of [
    '[coordinators-fake]',
    '[volunteers]',
    '[coordinators',
    '[]',
    '',
  ]) {
    assert.equal((await run(event('volunteer-a', missionList, { groups }))).statusCode, 403)
  }
})

test('missionRequest uses GET for listing and POST with empty body for approvals', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, ...init })
    return {
      ok: true,
      status: 200,
      async json() { return { ok: true } },
    }
  }

  await missionRequest('tok', '', undefined, undefined, fakeFetch)
  await missionRequest('tok', '', { destination: 'Depot', requirement: 6, taskIds: ['pick-001'] }, undefined, fakeFetch)
  await missionRequest('tok', '/mission-1/approve', undefined, undefined, fakeFetch)
  await missionRequest('tok', '/mission-1/approve', undefined, 'POST', fakeFetch)

  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[0].body, undefined)

  assert.equal(calls[1].method, 'POST')
  assert.equal(calls[1].headers['content-type'], 'application/json')
  assert.match(calls[1].body, /Depot/)

  assert.equal(calls[2].method, 'POST')
  assert.equal(calls[2].body, undefined)
  assert.equal(calls[2].headers['content-type'], undefined)

  assert.equal(calls[3].method, 'POST')
  assert.equal(calls[3].body, undefined)
  assert.equal(calls[3].headers['content-type'], undefined)
})

test('a reviewed recommendation cannot take stock reserved before submission', async t => {
  const { run } = await fixture(t)
  const inventory = async () => JSON.parse((await run(asCoordinator(missionList))).body)
  const review = findSupplies((await inventory()).options, 10)
  assert.equal((await run(createMission('Other shelter', 4, ['pick-002']))).statusCode, 201)
  const stale = await run(createMission('Station', 10, review.packages.map(p => p.taskId)))
  assert.equal(stale.statusCode, 409)
  const latest = await inventory()
  assert.equal(latest.missions.length, 1)
  assert.equal(latest.options[0].missionState, null)
  assert.equal(findSupplies(latest.options, 10).total, 14)
})

test('only approved routes expose destinations to a volunteer, without owner identity', async t => {
  const { run } = await fixture(t)
  const read = async sub => JSON.parse((await run(event(sub, list))).body).pickups
  const draft = JSON.parse((await run(createMission('Maple Shelter', 10, ['pick-001', 'pick-002']))).body)
  assert.ok((await read('alice')).every(p => p.destination === null))
  assert.equal((await run(asCoordinator(missionApprove, { missionId: draft.missionId }))).statusCode, 200)
  const offered = volunteerTasks(await read('alice')).available
  assert.deepEqual(offered.map(p => p.destination), ['Maple Shelter', 'Maple Shelter'])
  assert.equal((await run(asVolunteer(claim, { taskId: offered[0].taskId, body: { assignmentId: offered[0].assignmentId } }))).statusCode, 200)
  const personal = volunteerTasks(await read('alice'))
  assert.equal(personal.available.length, 1)
  assert.equal(personal.mine[0].destination, 'Maple Shelter')
  const other = await read('bob')
  assert.equal(other[0].destination, null)
  assert.doesNotMatch(JSON.stringify(other), /alice|ananya|createdBy|approvedBy|owner/)
  assert.equal(volunteerTasks(other).mine.length, 0)
})
