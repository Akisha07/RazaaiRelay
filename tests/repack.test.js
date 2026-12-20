import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { allocationPlan, siteCoverage } from '../src/coverage.js'
import { eligibleBundles } from '../src/operations.js'

async function setup(need, amounts) {
  const f = await createDemoFixture()
  const add = async (type, name) => (await f.send('POST /places', { type, name, cityId: 'mumbai',
    latitude: 19.041123, longitude: 72.821234, clientRequestId: randomUUID() })).placeId
  const siteId = await add('site', 'Test destination')
  await f.send('POST /requests', { siteId, requestedQuantity: need, clientRequestId: randomUUID() })
  const points = []
  for (const [index, qty] of amounts.entries()) {
    const pointId = await add('point', 'Test hub ' + index)
    points.push(pointId)
    await f.send('POST /stock', { pointId, bags: [qty], clientRequestId: randomUUID() })
  }
  const read = () => f.send('GET /missions')
  const stock = async () => (await read()).options.filter(o => points.includes(o.pointId))
  const request = () => f.request(siteId)
  const { requestId, version } = await request()
  const payload = tasks => ({ siteId, requestId, expectedRequestVersion: version, taskIds: tasks.map(t => t.taskId) })
  const draft = tasks => f.send('POST /missions', payload(tasks))
  const split = (body, who) => f.send('POST /repack', body, undefined, who)
  const coverage = async () => siteCoverage(await request(), (await read()).missions)
  return { ...f, read, points, stock, request, payload, draft, split, coverage }
}

const parts = (parent, n) => ({ pointId: parent.pointId, bundleId: parent.bundleId,
  bags: [n, parent.blankets - n], clientRequestId: randomUUID() })

for (const [need, amounts, allocation, remaining] of [[18,[20],[18],2], [50,[30],[30],0], [40,[30,20],[30,10],10]]) {
  test('real handler allocates ' + need + ' from ' + amounts.join('+') + ' without changing demand', async () => {
    const f = await setup(need, amounts)
    const plan = allocationPlan(await f.stock(), need)
    const chosen = [...plan.whole]
    if (plan.parent) {
      const body = parts(plan.parent, plan.bags[0])
      const result = await f.split(body)
      assert.deepEqual((await f.split(body)).bundleIds, result.bundleIds)
      assert.equal(new Set([plan.parent.bundleId,...result.bundleIds]).size, 3)
      const active = await f.stock()
      assert.ok(!active.some(b => b.bundleId === plan.parent.bundleId))
      const children = result.bundleIds.map(id => active.find(b => b.bundleId === id))
      assert.ok(children.every(b => b.pointId === body.pointId && b.parentBundleId === body.bundleId))
      assert.deepEqual(children.map(b => b.blankets), body.bags)
      chosen.push(children[0])
      await assert.rejects(f.split(parts(plan.parent, 1)), /409/)
      await assert.rejects(f.draft([plan.parent]), /400|409/)
    }
    assert.deepEqual(chosen.map(b => b.blankets), allocation)
    await f.open(f.payload(chosen))
    const rows = await f.stock()
    assert.equal(rows.reduce((n,b) => n + b.blankets, 0), amounts.reduce((a,b) => a+b))
    assert.equal(eligibleBundles(rows).reduce((n,b) => n + b.blankets,0), remaining)
    assert.equal((await f.request()).requestedQuantity, need)
    assert.equal((await f.coverage()).unallocated, need - plan.total)
    const { pickups } = await f.send('GET /pickups', undefined, undefined, 'mumbai-carrier')
    assert.equal(pickups.filter(t => f.points.includes(t.pointId) && t.assignmentId).length, chosen.length)
    if (plan.parent) assert.ok(!pickups.some(t => t.bundleId === plan.parent.bundleId))
  })
}

test('competing repacks serialize and invalid or unauthorized splits leave inventory untouched', async () => {
  const f = await setup(18,[20])
  const [parent] = await f.stock()
  const body = parts(parent,18)
  await assert.rejects(f.split(body, 'mumbai-carrier'), /403/)
  for (const bags of [[19,2], [17,2], [0,20], [18.5,1.5], [20], [-1,21]]) {
    await assert.rejects(f.split({ ...body,bags }), /400/)
  }
  assert.deepEqual(await f.stock(), [parent])
  const results = await Promise.allSettled([f.split(body), f.split(parts(parent,12))])
  assert.equal(results.filter(r => r.value).length, 1)
  assert.match(results.find(r => r.reason).reason.message, /409/)
  assert.equal((await f.stock()).length, 2)
})

test('a concurrent reservation and repack cannot both win', async () => {
  const f = await setup(20,[20])
  const [parent] = await f.stock()
  const results = await Promise.allSettled([f.draft([parent]), f.split(parts(parent,18))])
  assert.equal(results.filter(r => r.value).length, 1)
  const rows = await f.stock()
  assert.equal(rows.reduce((n,b) => n+b.blankets,0),20)
  assert.equal((await f.coverage()).committed, rows.length === 1 ? 20 : 0)
})

test('no split of draft, approved, claimed, collected or delivered stock and full accounting across custody', async () => {
  const f = await setup(50,[30,20])
  const stock = await f.stock()
  const tasks = f.points.map(id => stock.find(t => t.pointId === id))
  const { missionId } = await f.draft(tasks)
  const locked = async task => assert.rejects(f.split(parts(task,1)), /409/)
  await locked(tasks[0])
  await f.send('POST /missions/{missionId}/approve', undefined, { missionId })
  await locked(tasks[0])
  const { pickups } = await f.send('GET /pickups', undefined, undefined, 'mumbai-carrier')
  for (const task of tasks) {
    const { assignmentId, labelCode } = pickups.find(t => t.taskId === task.taskId)
    const act = (action, body) => f.send('POST /pickups/{taskId}/' + action, body, { taskId: task.taskId }, 'mumbai-carrier')
    const { claimId } = await act('claim', { assignmentId })
    const ids = { missionId, assignmentId, claimId }
    await locked(task)
    await act('complete', { ...ids, bundleId: task.bundleId, collectionMethod: 'QR_SCANNED' })
    await locked(task)
    if (task.blankets === 20) {
      await act('arrive', { ...ids, labelCode, method: 'MANUAL_REPORTED' })
      await act('deliver', { ...ids, labelCode })
      await locked(task)
    }
  }
  assert.deepEqual(await f.coverage(), { reserved:0, transit:30, committed:30, delivered:20, outstanding:30, unallocated:0 })
  assert.equal((await f.stock()).length, 2)
})

test('50 requested, 10 reserved, 20 in transit and 20 reported handed off', () => {
  const link = { requestId: 'r', siteId: 's' }
  const request = { ...link, requestedQuantity: 50, activeCoverageQuantity: 30, deliveredQuantity: 20, uncoveredQuantity: 0 }
  const tasks = ['CLAIMED','PICKED_UP','DELIVERED'].map((state,i) => ({ state, blankets:i ? 20 : 10 }))
  assert.deepEqual(siteCoverage(request, [{...link,tasks}]), {
    reserved:10, transit:20, committed:30, delivered:20, outstanding:30, unallocated:0,
  })
  assert.equal(siteCoverage(request, []), null)
})

test('exact whole bag matches are preferred even beyond the first twelve options', () => {
  const bags = Array.from({ length: 13 }, (_,i) => ({ taskId: String(i), blankets:i === 12 ? 3 : 20,
    state:'AVAILABLE', missionState:null }))
  const plan = allocationPlan(bags, 23)
  assert.equal(plan.parent, undefined)
  assert.deepEqual(plan.whole.map(b => b.blankets), [20,3])
  assert.deepEqual(allocationPlan(bags.reverse(),23),plan)
})


test('released seeded QR is retired without losing the cancelled mission or reusing its generation', async () => {
  const f = await createDemoFixture()
  const list = () => f.send('GET /pickups', undefined, undefined, 'delhi-carrier')
  const before = (await list()).pickups.find(t => t.bundleId === 'demo26-bag-D6A')
  await f.send('POST /missions/{missionId}/cancel', undefined, { missionId: f.initial })
  const split = await f.send('POST /repack', parts(before,4))
  const offers = await list()
  assert.ok(offers.retiredBundleIds.includes(before.bundleId))
  await assert.rejects(f.send('POST /pickups/{taskId}/claim', { assignmentId: before.assignmentId },
    { taskId: before.taskId }, 'delhi-carrier'), /404|409/)
  const data = await f.send('GET /missions')
  assert.equal(data.missions.find(m => m.missionId === f.initial).state, 'CANCELLED')
  const [first] = split.bundleIds.map(id => data.options.find(o => o.bundleId === id))
  const { requestId, version } = await f.request(before.siteId)
  await f.open({ siteId: before.siteId, requestId, expectedRequestVersion: version, taskIds: [first.taskId] })
  const task = (await list()).pickups.find(t => t.taskId === first.taskId)
  assert.ok(task.assignmentId && task.assignmentId !== before.assignmentId)
  await assert.rejects(f.send('POST /pickups/{taskId}/claim', { assignmentId: before.assignmentId },
    { taskId: task.taskId }, 'delhi-carrier'), /409/)
})

test('15 blankets repack into 7 + 5 + 3 physically distinct packages and reject double splits', async () => {
  const f = await setup(15, [15])
  const [parent] = await f.stock()
  const body = { pointId: parent.pointId, bundleId: parent.bundleId, bags: [7, 5, 3], clientRequestId: randomUUID() }
  const res = await f.split(body)
  assert.equal(res.bundleIds.length, 3)
  assert.equal(new Set([parent.bundleId, ...res.bundleIds]).size, 4)
  const active = await f.stock()
  assert.ok(!active.some(b => b.bundleId === parent.bundleId))
  assert.deepEqual(res.bundleIds.map(id => active.find(b => b.bundleId === id)?.blankets), [7, 5, 3])
  assert.equal(active.reduce((sum, b) => sum + b.blankets, 0), 15)
  await assert.rejects(f.split({ ...body, clientRequestId: randomUUID() }), /409/)
})

test('draft mission approval blocks while latest field report is unverified and unlocks after verify', async () => {
  const f = await setup(10, [10])
  const live = await f.read()
  const customSite = live.places.sites.find(s => s.areaName === 'Test destination')
  const req = await f.request(customSite.id)
  const [bag] = await f.stock()
  const draft = await f.draft([bag])
  // Unverified latest observation blocks approval
  await f.send('POST /field', {
    action: 'observe', siteId: customSite.id, peopleLacking: 10, exposure: 'Outdoors',
    ageBands: { unknown: true }, notes: 'Fresh count', clientRequestId: randomUUID(),
  })
  await assert.rejects(f.send('POST /missions/{missionId}/approve', undefined, { missionId: draft.missionId }), /409/)
  const latest = (await f.send('GET /field')).observations.find(o => o.siteId === customSite.id && o.verification === 'Unverified')
  await f.send('POST /field', {
    action: 'verify', siteId: customSite.id, observationId: latest.id, reason: 'Checked', clientRequestId: randomUUID(),
  })
  const approved = await f.send('POST /missions/{missionId}/approve', undefined, { missionId: draft.missionId })
  assert.equal(approved.state, 'APPROVED')
  assert.equal(req.requestedQuantity, 10)
})

test('P1 mission approval concurrency race rejects when unverified observe commits mid-transaction and preserves post-approve reports', async () => {
  const { createHandler } = await import('../backend/service.mjs')
  const { createFakeDb } = await import('./fakeDynamo.mjs')
  const { regionalTasks } = await import('../backend/places.mjs')
  const [bag] = regionalTasks.filter(t => t.cityId === 'delhi')
  const { seedItem } = await import('../backend/catalog.mjs')
  const db = createFakeDb()
  db.createTable('bundles', 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable('relief', 'PK', 'SK')
  await db.putItem({ TableName: 'bundles', Item: { ...seedItem(bag), cityId: { S: bag.cityId }, code: { S: bag.code }, demo: { BOOL: true } } })
  const run = (sub, groups, routeKey, body, pathParameters) => createHandler(db, 'bundles', 'c', 'missions', 'coordinators', 'relief')({
    routeKey, pathParameters,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    requestContext: { authorizer: { jwt: { claims: { token_use: 'access', client_id: 'c', sub, 'cognito:groups': groups } } } },
  })
  const reqRes = JSON.parse((await run('coord', '[coordinators]', 'POST /requests', { siteId: 'delhi-chandni-chowk', requestedQuantity: 6, clientRequestId: 'r1' })).body)
  const draftRes = JSON.parse((await run('coord', '[coordinators]', 'POST /missions', { siteId: 'delhi-chandni-chowk', requestId: reqRes.request.requestId, expectedRequestVersion: 1, taskIds: [bag.taskId] })).body)

  // Order 1: verified report (or no report) read -> concurrent unverified observe commits BEFORE approve transactWriteItems -> 409!
  const origTx = db.transactWriteItems.bind(db)
  let raced = false
  db.transactWriteItems = async tx => {
    if (!raced && tx.TransactItems.some(w => w.Update?.TableName === 'missions')) {
      raced = true
      db.transactWriteItems = origTx
      const obsRes = await run('delhi-v', '[delhi-volunteers]', 'POST /field', {
        action: 'observe', siteId: 'delhi-chandni-chowk', peopleLacking: 6, exposure: 'Outdoors',
        ageBands: { unknown: true }, notes: 'Raced report', clientRequestId: 'obs-race',
      })
      assert.equal(obsRes.statusCode, 200)
    }
    return origTx(tx)
  }
  const racedApprove = await run('coord', '[coordinators]', 'POST /missions/{missionId}/approve', undefined, { missionId: draftRes.missionId })
  assert.equal(racedApprove.statusCode, 409)
  db.transactWriteItems = origTx

  // Verify the raced observation, then approve succeeds cleanly
  const obsId = JSON.parse((await run('coord', '[coordinators]', 'GET /field')).body).observations[0].id
  await run('coord', '[coordinators]', 'POST /field', { action: 'verify', siteId: 'delhi-chandni-chowk', observationId: obsId, clientRequestId: 'v-race' })
  const okApprove = await run('coord', '[coordinators]', 'POST /missions/{missionId}/approve', undefined, { missionId: draftRes.missionId })
  assert.equal(okApprove.statusCode, 200)
  assert.equal(JSON.parse(okApprove.body).state, 'APPROVED')

  // Order 2: approve committed FIRST -> subsequent unverified report never invalidates approved mission or idempotent replay
  assert.equal((await run('delhi-v', '[delhi-volunteers]', 'POST /field', {
    action: 'observe', siteId: 'delhi-chandni-chowk', peopleLacking: 9, exposure: 'Outdoors',
    ageBands: { unknown: true }, notes: 'Post-approve report', clientRequestId: 'obs-post',
  })).statusCode, 200)
  const replayApprove = await run('coord', '[coordinators]', 'POST /missions/{missionId}/approve', undefined, { missionId: draftRes.missionId })
  assert.equal(replayApprove.statusCode, 200)
  assert.equal(JSON.parse(replayApprove.body).state, 'APPROVED')
})
