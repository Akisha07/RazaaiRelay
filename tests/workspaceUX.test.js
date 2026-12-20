import test from 'node:test'
import assert from 'node:assert/strict'
import { inventoryScope, deriveAwsFourStateLedger, custodyStage, missingCustody } from '../src/operations.js'
import { rememberSelection, takeSelection } from '../src/draftRecovery.js'
import { createDemoFixture } from '../scripts/demo-fixture.mjs'

test('inventory view totals reconcile with unassigned historical custody and isolate handoffs', () => {
  const inventory = [
    { id: 'd', cityId: 'delhi', available: 6, approved: 4 },
    { id: 'm', cityId: 'mumbai', available: 8 },
    { id: 'p', pickedUp: 18 },
  ].map(row => ({ available: 0, approved: 0, claimed: 0, reserved: 0, delivered: 0, pickedUp: 0, ...row }))
  const data = { inventory, options: [], missions: [] }
  const counts = id => {
    const { free, reserved, withVolunteers, delivered, knownTotal } = deriveAwsFourStateLedger(inventoryScope(data, id))
    return [free, reserved, withVolunteers, delivered, knownTotal]
  }
  assert.deepEqual(counts('all'), [14,4,18,0,36])
  assert.deepEqual(counts('delhi'), [6,4,0,0,10])
  assert.deepEqual(counts('mumbai'), [8,0,0,0,8])
  assert.deepEqual(counts('historical'), [0,0,18,0,18])
  data.missions.push({ tasks: [{ state: 'DELIVERED', pointId: 'm' }] })
  assert.equal(inventoryScope(data, 'delhi').missions.length, 0)
})

test('real handler distinguishes available, historical custody, arrival and reported handoff', async () => {
  const { send } = await createDemoFixture()
  const { pickups } = await send('GET /pickups', undefined, undefined, 'legacyVolunteer')
  const bags = pickups.filter(p => p.mine)
  assert.equal(bags.length, 3)
  assert.equal(pickups.filter(p => !p.mine).length, 0)
  const delhiOffers = (await send('GET /pickups', undefined, undefined, 'delhi-vol')).pickups
  assert.equal(custodyStage(delhiOffers.find(p => !p.mine && p.state === 'AVAILABLE')), 'Available')
  for (const bag of bags) {
    assert.deepEqual(missingCustody(bag), [])
    assert.equal(custodyStage(bag), 'Collected')
    assert.equal(custodyStage({ ...bag, arrivedAt: 'now' }), 'Arrived')
    assert.equal(custodyStage({ ...bag, state: 'DELIVERED' }), 'Handoff reported')
    assert.deepEqual(missingCustody({ ...bag, claimId: null, labelCode: null }), ['claim record', 'package label'])
  }
})

test('draft reminder is single-use, account-bound and contains no token or write payload', () => {
  const storage = new Map()
  const adapter = { setItem: (k,v) => storage.set(k,v), getItem: k => storage.get(k), removeItem: k => storage.delete(k) }
  const token = sub => 'header.' + btoa(JSON.stringify({ sub })) + '.signature'
  const data = { options: [{ taskId: 'a' }, { taskId: 'b' }] }
  const save = () => rememberSelection(token('alice'), 'site', ['b'], adapter)
  save()
  assert.doesNotMatch([...storage.values()][0], /signature|requestId|POST/)
  assert.equal(takeSelection(token('bob'), data, adapter), null)
  save()
  assert.deepEqual(takeSelection(token('alice'), data, adapter), { siteId: 'site', bags: [data.options[1]] })
  assert.equal(takeSelection(token('alice'), data, adapter), null)
})
