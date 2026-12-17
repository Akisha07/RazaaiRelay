import test from 'node:test'
import assert from 'node:assert/strict'
import { tasks } from '../backend/catalog.mjs'
import { findSupplies, overview, volunteerTasks } from '../src/operations.js'
import { loadWorkspace } from '../src/pickupClient.js'

const free = tasks.map(task => ({ ...task, state: 'AVAILABLE', missionState: null }))

test('exact requirements reserve only the packages needed', () => {
  const match = findSupplies(free, 10)
  assert.deepEqual(match.packages.map(p => p.blankets), [6, 4])
  assert.equal(match.total, 10)
  assert.equal(match.excess, 0)
  assert.equal(findSupplies(free, 8).packages.length, 1)
})

test('whole packages minimise excess and report shortages without a partial draft', () => {
  const result = findSupplies(free, 11)
  assert.deepEqual(result.packages.map(p => p.blankets), [4, 8])
  assert.equal(result.excess, 1)
  assert.deepEqual(findSupplies(free, 19), { available: 18, shortage: 1, packages: [], total: 0 })
  for (const value of [0, -1, 1.5, NaN]) assert.throws(() => findSupplies(free, value))
})

test('draft, approved, claimed and collected packages never enter a recommendation', () => {
  for (const patch of [{ missionState: 'APPROVED' }, { missionState: 'DRAFT' },
    { state: 'CLAIMED' }, { state: 'PICKED_UP' }]) {
    const result = findSupplies([{ ...free[0], ...patch }, free[1]], 6)
    assert.equal(result.available, 4)
    assert.equal(result.shortage, 2)
  }
})

test('tie breaks prefer fewer pickups and then stable IDs independent of response order', () => {
  const options = [free[0], free[1], { ...free[2], blankets: 10 },
    { ...free[2], taskId: 'pick-004', bundleId: 'bundle-004', blankets: 10 }]
  for (const input of [options, [...options].reverse()]) {
    assert.deepEqual(findSupplies(input, 10).packages.map(p => p.taskId), ['pick-003'])
  }
})

test('only explicit mission denial opens volunteer data and errors never grant access', async () => {
  const fail = status => async () => { throw Object.assign(new Error('Denied'), { status }) }
  const coordinator = await loadWorkspace('token', async () => ({ missions: [] }), assert.fail)
  assert.deepEqual(coordinator, { role: 'Coordinator', data: { missions: [] } })
  const volunteer = await loadWorkspace('token', fail(403), async () => ({ pickups: [] }))
  assert.deepEqual(volunteer, { role: 'Volunteer', data: { pickups: [] } })
  for (const status of [401, 503]) await assert.rejects(loadWorkspace('token', fail(status), assert.fail), { status })
  await assert.rejects(loadWorkspace('token', fail(403), fail(401)), { status: 401 })
})

test('volunteer lists separate approved opportunities from personal and other claims', () => {
  const ready = { ...free[0], missionState: 'APPROVED' }
  const mine = { ...free[1], state: 'CLAIMED', mine: true }
  const other = { ...free[2], state: 'CLAIMED', mine: false }
  const draft = { ...free[0], missionState: 'DRAFT' }
  assert.deepEqual(volunteerTasks([...free, draft, ready, mine, other]), { available: [ready], mine: [mine] })
  assert.deepEqual(overview({ inventory: [{ total: 18, available: 0 }], options: [ready, mine, other] }),
    { total: 18, free: 0, committed: 6, waiting: 1, claimed: 2 })
})
