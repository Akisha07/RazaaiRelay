import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'

const report = { peopleLacking: 7, exposure: 'Outdoors', notes: 'North entrance', ageBands: { unknown: true } }
const location = { cityId: 'delhi', name: 'Trial shelter', latitude: 28.65, longitude: 77.22 }

async function setup() {
  const f = await createDemoFixture()
  const post = (body, user) => f.send('POST /field', { clientRequestId: randomUUID(), ...body }, undefined, user)
  const inbox = () => f.send('GET /field')
  return { ...f, post, inbox }
}

test('proposal is private, pending and cannot create demand or an approved site without staff', async () => {
  const f = await setup()
  const proposalId = randomUUID()
  const submit = { action: 'propose', clientRequestId: proposalId, location, ...report }
  await f.post(submit, 'delhi-v1')
  await f.post(submit, 'delhi-v1')
  assert.equal((await f.inbox()).proposals.length, 1)
  assert.equal((await f.call('GET /field', undefined, undefined, 'delhi-v1')).statusCode, 403)
  assert.equal((await f.inbox()).places?.sites?.some(s => s.areaName === location.name) ?? false, false)
  const approval = { action: 'approveSite', proposalId, reason: 'Checked pin' }
  await assert.rejects(f.post(approval, 'delhi-v1'), /403/)
  await assert.rejects(f.post({ ...submit, clientRequestId: randomUUID(), reportedBy: 'staff' }, 'delhi-v1'), /400/)
  const approved = await f.call('POST /field', JSON.stringify({ ...approval, clientRequestId: randomUUID() }))
  assert.equal(approved.statusCode, 200)
  const { placeId } = JSON.parse(approved.body)
  await assert.rejects(f.post({ ...approval, action: 'rejectSite' }), /409/)
  const { proposals, observations, places } = await f.inbox()
  assert.ok(places.sites.some(s => s.id === placeId))
  assert.equal(proposals[0].decision.placeId, placeId)
  const obs = observations.find(o => o.siteId === placeId)
  assert.equal(obs.reportedBy, 'delhi-v1')
  assert.equal(obs.reportedAt, proposals[0].at)
  assert.equal(obs.verification, 'Unverified')
  assert.equal(await f.request(placeId), undefined)
})

test('report approval and linked request persist separately without free bags, revisions retain provenance', async () => {
  const f = await setup()
  const siteId = (await f.send('POST /places', { ...location, type: 'site', clientRequestId: randomUUID() })).placeId
  const observe = async peopleLacking => {
    await f.post({ ...report, peopleLacking, action: 'observe', siteId }, 'delhi-volunteer-2')
    return (await f.inbox()).observations.find(o => o.siteId === siteId).id
  }
  const observationId = await observe(7)
  const verify = { action: 'verify', siteId, observationId, reason: 'Count checked by phone' }
  const create = { action: 'create', siteId, observationId, clientRequestId: randomUUID() }
  await assert.rejects(f.post(create), /409/)
  await assert.rejects(f.post(verify, 'delhi-volunteer-2'), /403/)
  await f.post(verify)
  await assert.rejects(f.post(create, 'delhi-volunteer-2'), /403/)
  await f.post(create)
  await f.post(create)
  const request = await f.request(siteId)
  assert.equal(request.uncoveredQuantity, 7)
  const { observations, events } = await f.inbox()
  const obs = observations.find(o => o.id === observationId)
  assert.equal(obs.reportedBy, 'delhi-volunteer-2')
  assert.equal(obs.reason, verify.reason)
  assert.equal(events.find(e => e.action === 'create' && e.observationId === observationId).requestId, request.requestId)
  const next = await observe(3)
  await f.post({ ...verify, observationId: next })
  await f.post({ siteId, observationId: next, action: 'revise', requestId: request.requestId,
    expectedRequestVersion: request.version, requestedQuantity: 3, cancelMissionIds: [] })
  assert.equal((await f.request(siteId)).uncoveredQuantity, 3)
  const last = await observe(2)
  await f.post({ ...verify, action: 'reject', observationId: last, reason: 'Wrong entrance' })
  await assert.rejects(f.post({ ...verify, observationId: last }), /409/)
  assert.equal((await f.inbox()).observations.find(o => o.id === last).verification, 'Rejected')
  assert.equal((await f.request(siteId)).requestedQuantity, 3)
})

test('rejected locations stay outside the catalog even on a later approval attempt', async () => {
  const f = await setup()
  const proposalId = randomUUID()
  await f.post({ action: 'propose', clientRequestId: proposalId, location, ...report }, 'delhi-volunteer')
  const reject = { action: 'rejectSite', proposalId, reason: 'Incorrect pin' }
  await assert.rejects(f.post(reject, 'delhi-volunteer'), /403/)
  await f.post(reject)
  await assert.rejects(f.post({ ...reject, action: 'approveSite' }), /409/)
  const { observations, proposals, places } = await f.inbox()
  assert.equal(proposals[0].decision.reason, reject.reason)
  assert.ok(!places?.sites?.some(s => s.areaName === location.name))
  assert.ok(!observations.some(o => o.notes === report.notes))
})

test('competing proposal decisions have one winner and no orphaned site or report', async () => {
  const f = await setup()
  const proposalId = randomUUID()
  await f.post({ action: 'propose', clientRequestId: proposalId, location, ...report }, 'delhi-v')
  const results = await Promise.allSettled(['approveSite', 'rejectSite'].map(action =>
    f.post({ action, proposalId, reason: 'Reviewed' })))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const { proposals, observations, places } = await f.inbox()
  const approved = Boolean(proposals[0].decision.placeId)
  assert.equal(Boolean(places?.sites?.some(s => s.areaName === location.name)), approved)
  assert.equal(observations.some(o => o.notes === report.notes), approved)
})
