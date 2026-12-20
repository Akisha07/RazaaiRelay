import test from 'node:test'
import assert from 'node:assert/strict'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { directionsUrl, getReliefSite } from '../src/geography.js'
import { validateRequestDraft } from '../src/operations.js'
import { parseBagQR } from '../src/bagScanner.js'
import { randomUUID } from 'node:crypto'

const pin = { latitude: 19.041913, longitude: 72.840629 }
const place = type => ({ type, cityId: 'mumbai', name: 'Mumbai test ' + type, ...pin, clientRequestId: randomUUID() })

test('Mumbai field intake, independent demand, approval, custody and precise GPS handoff', async () => {
  const f = await createDemoFixture()
  const { placeId: pointId } = await f.send('POST /places', { ...place('point'), latitude: 19.052311 })
  const { placeId: siteId } = await f.send('POST /places', place('site'))
  const stock = { pointId, bags: [9, 3], clientRequestId: randomUUID() }
  const { bundleIds } = await f.send('POST /stock', stock)
  assert.equal((await f.send('POST /stock', stock)).replay, true)
  await assert.rejects(f.send('POST /stock', { ...stock, bags: [12] }), /409/)
  const read = () => f.send('GET /missions')
  const { options, inventory, places } = await read()
  assert.equal(inventory.find(p => p.id === pointId).available, 12)
  for (const n of [3, 9, 28, 32, 40]) assert.ok(validateRequestDraft(siteId, n, places.sites).valid)
  await f.send('POST /requests', { siteId, requestedQuantity: 9, clientRequestId: randomUUID() })
  const taskId = options.find(t => t.bundleId === bundleIds[0]).taskId
  const { requestId, version } = await f.request(siteId)
  const missionId = await f.open({ siteId, requestId, expectedRequestVersion: version, taskIds: [taskId] })
  const pickups = await f.send('GET /pickups', undefined, undefined, 'mumbai-carrier')
  const task = pickups.pickups.find(t => t.taskId === taskId)
  assert.equal(task.missionId, missionId)
  const site = getReliefSite(siteId, pickups.places.sites)
  assert.equal(new URL(directionsUrl(site)).searchParams.get('destination'), '19.041913,72.840629')
  const act = (action, body) => f.send('POST /pickups/{taskId}/' + action, body, { taskId }, 'mumbai-carrier')
  const { assignmentId, labelCode } = task
  const { claimId } = await act('claim', { assignmentId })
  const ids = { assignmentId, missionId, claimId }
  const host = 'https://prod.d1p4zfaxkbdasf.amplifyapp.com'
  const bundleId = parseBagQR(host + '/#bundle=' + bundleIds[0], host)
  await act('complete', { ...ids, bundleId, collectionMethod: 'QR_SCANNED' })
  const report = await act('arrive', { ...ids, labelCode, method: 'LOCATION_SUPPORTED',
    position: { ...pin, timestamp: Date.now(), accuracy: 8 } })
  assert.equal(report.arrival.distance, 0)
  assert.equal((await f.request(siteId)).activeCoverageQuantity, 9)
  await act('deliver', { ...ids, labelCode })
  assert.equal((await f.request(siteId)).deliveredQuantity, 9)
  const hub = (await read()).inventory.find(p => p.id === pointId)
  assert.deepEqual([hub.total, hub.available, hub.pickedUp, hub.delivered], [12,3,0,9])
})

test('field catalog rejects unauthorized changes, races, invalid sizes and pins', async () => {
  const f = await createDemoFixture()
  const item = place('point')
  await assert.rejects(f.send('POST /places', item, undefined, 'mumbai-volunteer'), /403/)
  await assert.rejects(f.send('POST /places', { ...item, latitude: 91 }), /400/)
  const result = await Promise.allSettled([f.send('POST /places', item), f.send('POST /places', place('point'))])
  assert.equal(result.filter(r => r.value).length, 1)
  const pointId = result.find(r => r.value).value.placeId
  const stock = { pointId, bags: [2], clientRequestId: randomUUID() }
  await assert.rejects(f.send('POST /stock', stock, undefined, 'mumbai-volunteer'), /403/)
  for (const bags of [[1.5], [], [-2], [0]]) await assert.rejects(f.send('POST /stock', { ...stock, bags }), /400/)
  const { placeId: siteId } = await f.send('POST /places', place('site'))
  await f.send('POST /requests', { siteId, requestedQuantity: 40, clientRequestId: randomUUID() })
  assert.equal((await f.request(siteId)).uncoveredQuantity, 40)
})
