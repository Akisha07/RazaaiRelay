import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'
import { buildFieldWriteFeedback } from '../src/operations.js'

const action = (siteId, action) => ({ siteId, action, clientRequestId: randomUUID() })
const site = async f => (await f.send('POST /places', { type:'site', name:'Test site', cityId:'mumbai',
  latitude:19.041913, longitude:72.840629, clientRequestId:randomUUID() })).placeId
const request = siteId => ({ siteId, requestedQuantity:1, clientRequestId:randomUUID() })

test('shared archive preserves sites and evidence, restricts both actions and blocks new work', async()=>{
  const f = await createDemoFixture()
  const id = await site(f)
  const change = action(id,'archive')
  const report = () => f.send('POST /field',{...action(id,'observe'),peopleLacking:1,exposure:'Outdoors',notes:'',ageBands:{unknown:true}},undefined,'mumbai-volunteer')
  await report()
  await assert.rejects(f.send('POST /field',change,undefined,'mumbai-volunteer'),/403/)
  await f.send('POST /field',change)
  assert.ok((await f.send('POST /field',change)).replay)
  for(const [route,user] of [['GET /missions','coordinator'],['GET /pickups','mumbai-volunteer']]){
    const {places} = await f.send(route,undefined,undefined,user)
    assert.deepEqual(places.archivedSiteIds,[id])
    assert.ok(places.sites.some(s=>s.id===id))
  }
  await assert.rejects(report(),/409/)
  await assert.rejects(f.send('POST /requests',request(id)),/409.*archived/)
  await assert.rejects(f.send('POST /field',action(id,'restore'),undefined,'mumbai-volunteer'),/403/)
  await f.send('POST /field',action(id,'restore'))
  await f.send('POST /field',change)
  await f.send('POST /requests',request(id))
  const history = await f.send('GET /field')
  assert.equal(history.observations.filter(o=>o.siteId===id).length,1)
  assert.equal(history.events.filter(e=>e.siteId===id).length,3)
})

test('active assignments and outstanding demand block archive, resolved built-in request survives',async()=>{
  const f = await createDemoFixture()
  await assert.rejects(f.send('POST /field',action('delhi-kashmere-gate','archive')),/409.*Active missions/)
  const id='delhi-chandni-chowk'
  await assert.rejects(f.send('POST /field',action(id,'archive')),/409.*Uncovered/)
  const {requestId,version}=await f.request(id)
  await f.send('POST /field',{...action(id,'revise'),requestId,expectedRequestVersion:version,observationId:null,requestedQuantity:0,cancelMissionIds:[]})
  const before=await f.request(id)
  await f.send('POST /field',action(id,'archive'))
  await assert.rejects(f.send('POST /field',{...action(id,'revise'),requestId,expectedRequestVersion:before.version,observationId:null,requestedQuantity:2,cancelMissionIds:[]}),/409/)
  await f.send('POST /field',action(id,'restore'))
  assert.deepEqual(await f.request(id),before)
})

test('archive and direct request creation cannot both win',async()=>{
  const f=await createDemoFixture()
  const id=await site(f)
  const results=await Promise.allSettled([f.send('POST /field',action(id,'archive')),f.send('POST /requests',request(id))])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.match(results.find(r=>r.reason).reason.message,/409/)
  assert.equal(Boolean((await f.send('GET /missions')).places.archivedSiteIds?.includes(id)),!(await f.request(id)))
})

test('archive and restore feedback messages reflect exact actions and partial refresh failures truthfully', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.ok(app.includes("body.action === 'archive' ? 'Site archived for the team. Historical records remain available.'"))
  assert.ok(app.includes("body.action === 'restore' ? 'Site restored to active planning.'"))

  const archiveMsg = 'Site archived for the team. Historical records remain available.'
  const restoreMsg = 'Site restored to active planning.'
  const healthySync = { requestsOk: true, missionsOk: true, fieldOk: true, requests: [], stale: false, expired: false, refreshError: '' }

  const archiveOk = buildFieldWriteFeedback({ body: { action: 'archive', siteId: 's' }, before: null, synced: healthySync, successText: archiveMsg })
  assert.equal(archiveOk.refreshOk, true)
  assert.equal(archiveOk.message, archiveMsg)

  const restoreOk = buildFieldWriteFeedback({ body: { action: 'restore', siteId: 's' }, before: null, synced: healthySync, successText: restoreMsg })
  assert.equal(restoreOk.refreshOk, true)
  assert.equal(restoreOk.message, restoreMsg)

  for (const partial of [{ missionsOk: false }, { fieldOk: false }, { requestsOk: false }, { stale: true }]) {
    const res = buildFieldWriteFeedback({ body: { action: 'archive', siteId: 's' }, before: null, synced: { ...healthySync, ...partial }, successText: archiveMsg })
    assert.equal(res.refreshOk, false)
    assert.match(res.message, /Change saved\. Refresh incomplete\..*Do not submit again\./)
    assert.doesNotMatch(res.message, /Historical records remain available/)
  }
})
