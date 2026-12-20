import test from 'node:test'
import { drift, flagEarlierCounts } from '../src/drift.js'
import { forecastForPlace } from '../src/forecast.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { manifest, provision } from '../scripts/demo-data.mjs'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { deriveAwsFourStateLedger, eligibleBundles } from '../src/operations.js'
import { mapsUrl, straightLineKm, getReliefSite } from '../src/geography.js'

const gate = 'delhi-kashmere-gate'
const sarita = 'delhi-sarita-vihar'
const six = 'demo26-pick-D6A'
const four = 'demo26-pick-D4B'
const ledger = async f => {
  const { free, reserved, withVolunteers, delivered } = deriveAwsFourStateLedger(await f.send('GET /missions'))
  return [free, reserved, withVolunteers, delivered]
}

test('reviewed manifest is reproducible, insert only and excludes historical records', async () => {
  const plan = manifest()
  assert.deepEqual(plan, JSON.parse(readFileSync(new URL('../demo-manifest.json', import.meta.url))))
  const rows = plan.batches.flatMap(b => b.writes)
  assert.equal(rows.length, 34)
  assert.ok(rows.every(r => r.Put.ConditionExpression.startsWith('attribute_not_exists(')))
  assert.doesNotMatch(JSON.stringify(rows), /chandni-chowk|bundle-00[123]|"park"/)
  const f = await createDemoFixture()
  await provision(plan, { ...f.adapter, commit: () => assert.fail('duplicate write') })
  await assert.rejects(provision(manifest('2026-12-19T10:00:00Z'), f.adapter), /Different manifest/)
  const group = plan.batches[0]
  const key = { PK: { S: 'test-collision' }, SK: { S: 'test' } }
  await assert.rejects(f.adapter.commit([{ Put: { ...group.writes[0].Put, Item: key } }, group.writes[0]]))
  assert.ok(!(await f.adapter.read(key)))
  assert.deepEqual(await ledger(f), [8, 10, 18, 0])
})

test('regional stock and field evidence are linked and restricted by city', async () => {
  const f = await createDemoFixture()
  const { observations } = await f.send('GET /field')
  assert.equal(observations.length, 5)
  assert.equal(observations.filter(o => o.verification === 'Verified').length, 4)
  for (const o of observations) assert.equal((await f.request(o.siteId)).requestedQuantity, o.peopleLacking)
  const { options, inventory } = await f.send('GET /missions')
  assert.equal(eligibleBundles(options, 'delhi').length, 0)
  assert.equal(eligibleBundles(options, 'mumbai').length, 2)
  for (const p of inventory.filter(x => x.cityId === 'delhi')) {
    assert.match(mapsUrl(p), /^https:\/\/www.google.com\/maps/)
    assert.ok(straightLineKm(getReliefSite(gate), p) > 0)
  }
  const { requestId } = await f.request(sarita)
  await assert.rejects(f.open({ requestId, siteId: sarita, expectedRequestVersion: 1, taskIds: ['demo26-pick-M5C'] }), /destination city/)
})

test('new evidence, atomic revision, local rebooking, owner-only issue and handoff survive seed replay', async () => {
  const f = await createDemoFixture()
  const post = body => f.send('POST /field', { siteId: gate, ...body })
  await post({ action: 'observe', peopleLacking: 4, exposure: 'Outdoors', ageBands: { unknown: true }, notes: '', clientRequestId: 'new-count' })
  const observationId = (await f.send('GET /field')).observations.find(o => o.siteId === gate && !o.demo).id
  await post({ action: 'verify', observationId, clientRequestId: 'verify' })
  const request = await f.request(gate)
  await post({ action: 'revise', observationId, clientRequestId: 'change', requestId: request.requestId,
    expectedRequestVersion: request.version, requestedQuantity: 4, cancelMissionIds: [f.initial] })
  for (const [siteId, task] of [[gate, four], [sarita, six]]) {
    const { requestId, version } = await f.request(siteId)
    await f.open({ siteId, requestId, expectedRequestVersion: version, taskIds: [task] })
  }
  const offer = (await f.send('GET /pickups', undefined, undefined, 'delhi-alice')).pickups.find(t => t.taskId === six)
  assert.equal(offer.siteId, sarita)
  assert.equal(offer.latest.peopleLacking, 6)
  assert.equal(offer.latest.verified, true)
  assert.ok(offer.deliverBy && !offer.latest.notes && !offer.latest.reportedBy)
  const act = (name, data, user = 'delhi-alice') => f.send('POST /pickups/{taskId}/' + name, data, { taskId: six }, user)
  const { assignmentId, labelCode } = offer
  const { claimId } = await act('claim', { assignmentId })
  const problem = { assignmentId, claimId, reason: 'Delayed' }
  await assert.rejects(act('problem', problem), /409/)
  await act('complete', { assignmentId, claimId, missionId: offer.missionId, bundleId: offer.bundleId, collectionMethod: 'QR_SCANNED' })
  await assert.rejects(act('problem', problem, 'delhi-bob'), /409/)
  await assert.rejects(act('problem', { ...problem, claimId: 'stale' }), /409/)
  await act('problem', problem)
  await assert.rejects(act('problem', problem), /409/)
  await act('arrive', { assignmentId, claimId, labelCode })
  assert.deepEqual(await ledger(f), [8, 4, 24, 0])
  await act('deliver', { assignmentId, claimId, labelCode })
  await provision(manifest(), f.adapter)
  assert.deepEqual(await ledger(f), [8, 4, 18, 6])
  const end = await f.request(sarita)
  assert.equal(end.activeCoverageQuantity, 0)
  assert.equal(end.deliveredQuantity, 6)
  const { observations, events } = await f.send('GET /field')
  assert.ok(events.some(e => e.siteId === sarita && e.text.includes('Delayed')))
  const earlier = flagEarlierCounts(observations, events).find(o => o.siteId === sarita)
  assert.equal(earlier.beforeHandoff, true)
  assert.equal(drift(end, earlier), null)
  const [fresh] = flagEarlierCounts([{ siteId: sarita, reportedAt: Date.now() + 1000, peopleLacking: 2 }], events)
  assert.equal(drift(end, fresh).target, 8)
})

test('site estimates take precedence over city estimates without borrowing a neighbour', () => {
  const values = [{ id: 'delhi' }, { id: gate }]
  assert.equal(forecastForPlace(gate, values).id, gate)
  assert.equal(forecastForPlace(sarita, values).id, 'delhi')
  assert.equal(forecastForPlace('mumbai-kurla', values), null)
})
