import test from 'node:test'
import assert from 'node:assert/strict'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { checkArrival, evidenceView } from '../backend/arrival.mjs'

async function setup() {
  const f = await createDemoFixture()
  const read = async () => (await f.send('GET /pickups', undefined, undefined, 'delhi-alice')).pickups
    .find(t => t.bundleId === 'demo26-bag-D6A')
  const { assignmentId, missionId, taskId, bundleId, labelCode } = await read()
  const act = (name, body, user = 'delhi-alice') =>
    f.send('POST /pickups/{taskId}/' + name, body, { taskId }, user)
  const { claimId } = await act('claim', { assignmentId })
  const ids = { assignmentId, missionId, claimId }
  const collect = { ...ids, bundleId, collectionMethod: 'QR_SCANNED' }
  const dest = { ...ids, labelCode }
  const gps = (changes = {}) => ({ ...dest, method: 'LOCATION_SUPPORTED',
    position: { latitude: 28.6667, longitude: 77.2433, accuracy: 12, timestamp: Date.now(), ...changes } })
  return { f, read, act, collect, dest, gps }
}

test('collection binds bag, current assignment, mission, claimant and method', async () => {
  const { act, collect, read } = await setup()
  await assert.rejects(act('complete', collect, 'delhi-bob'), /409/)
  for (const patch of [{ bundleId: 'demo26-bag-D4B' }, { missionId: 'obsolete' },
    { assignmentId: 'old' }, { claimId: 'old' }, { collectionMethod: undefined }, { bundleId: undefined }]) {
    await assert.rejects(act('complete', { ...collect, ...patch }), /400|409/)
  }
  assert.equal((await read()).state, 'CLAIMED')
  assert.equal((await act('complete', collect)).replay, false)
  assert.equal((await act('complete', collect)).replay, true)
  assert.equal((await read()).collectionMethod, 'QR_SCANNED')
})

test('outside, poor accuracy, stale, forged or superseded readings leave manual reporting available', async () => {
  const { act, collect, dest, gps, read } = await setup()
  await act('complete', { ...collect, collectionMethod: 'MANUAL_ID' })
  assert.equal((await read()).collectionMethod, 'MANUAL_ID')
  await assert.rejects(act('deliver', dest), /409/)
  await assert.rejects(act('arrive', gps(), 'bob'), /409/)
  await assert.rejects(act('arrive', { ...gps(), missionId: 'old' }), /409/)
  for (const patch of [{ latitude: 28.67 }, { accuracy: 151 }, { accuracy: 0 }, { longitude: 190 },
    { timestamp: Date.now() - 61000 }, { timestamp: Date.now() + 10000 }, { latitude: null },
    { latitude: 0, longitude: 0, destination: { latitude: 0, longitude: 0 } }]) {
    await assert.rejects(act('arrive', gps(patch)), /422|400/)
  }
  await assert.rejects(act('arrive', { ...gps(), receipt: 'forged' }), /400/)
  assert.ok(!(await read()).arrivedAt)
  await act('arrive', { ...dest, method: 'MANUAL_REPORTED' })
  await assert.rejects(act('arrive', gps()), /409/)
  assert.deepEqual((await read()).arrival, { method: 'MANUAL_REPORTED' })
  assert.equal((await read()).state, 'PICKED_UP')
})

test('one arrival wins, receipt is private, short-lived and never authorizes delivery', async () => {
  const { f, act, read, collect, dest, gps } = await setup()
  await act('complete', collect)
  const results = await Promise.allSettled([act('arrive', gps()), act('arrive', gps())])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(results.find(r => r.reason).reason.message, /409/)
  const { arrival } = results.find(r => r.value).value
  assert.match(arrival.receipt, /^[\w-]{32}$/)
  assert.equal(arrival.distance, 0)
  assert.ok(arrival.expiresAt - Date.now() <= 300000 && arrival.expiresAt - Date.now() > 290000)
  const task = await read()
  assert.equal(task.state, 'PICKED_UP')
  assert.deepEqual(task.arrival, arrival)
  assert.ok(!('latitude' in arrival))
  const row = { state: { S: 'PICKED_UP' }, arrivalEvidence: { S: JSON.stringify(arrival) } }
  assert.ok(!evidenceView(row, true, arrival.expiresAt).arrival.receipt)
  const coordinator = await f.send('GET /missions')
  const mission = coordinator.missions.find(m => m.missionId === dest.missionId)
  assert.equal(mission.tasks.find(t => t.bundleId === collect.bundleId).arrival.method, 'LOCATION_SUPPORTED')
  assert.ok(!JSON.stringify(coordinator).includes(arrival.receipt))
  const events = (await f.send('GET /field')).events.filter(e => e.action === 'arrive' && e.bundleId === collect.bundleId)
  assert.equal(events.length, 1)
  assert.equal(events[0].missionId, dest.missionId)
  assert.equal(events[0].actor, 'delhi-alice')
  assert.equal(events[0].siteId, task.siteId)
  assert.match(events[0].receiptHash, /^[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify(events).includes(arrival.receipt))
  for (const receipt of [arrival.receipt, 'invalid']) {
    await assert.rejects(act('deliver', { ...dest, receipt }), /400/)
    await assert.rejects(act('deliver', { ...dest, labelCode: receipt }), /400/)
  }
  await act('deliver', dest)
  await assert.rejects(act('deliver', dest), /409/)
  const done = await read()
  assert.equal(done.state, 'DELIVERED')
  assert.ok(!done.arrival.receipt)
})

test('configurable radius uses distance plus accuracy before rounding', () => {
  const site = { latitude: 0, longitude: 0 }
  const check = (latitude, accuracy) => checkArrival({ method: 'LOCATION_SUPPORTED',
    position: { latitude, longitude: 0, accuracy, timestamp: 100 } }, site, 0, 100, 120)
  assert.equal(check(0, 120).method, 'LOCATION_SUPPORTED')
  assert.equal(check(0.001, 8).distance, 111.2)
  assert.ok(check(0.001, 9).error)
  assert.ok(check(0, Infinity).error)
})
