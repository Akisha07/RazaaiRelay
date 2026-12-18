import test from 'node:test'
import assert from 'node:assert/strict'
import { createHandler } from '../backend/service.mjs'
import { activeRequestKey, siteCities } from '../backend/requests.mjs'
import { RELIEF_SITES, COLLECTION_POINTS } from '../src/geography.js'
import { createFakeDb } from './fakeDynamo.mjs'

const table = 'test-relief'
const input = { siteId: 'delhi-kashmere-gate', requestedQuantity: 40, clientRequestId: 'op-1' }
const coordinator = { sub: 'ananya', client_id: 'test', token_use: 'access', 'cognito:groups': '[coordinators]' }

function fixture() {
  const db = createFakeDb()
  // No inventory, mission table or other service is present.
  db.createTable(table, 'PK', 'SK')
  const connect = () => createHandler(db, null, 'test', null, 'coordinators', table)
  const run = connect()
  const call = async (method, { body, claims = coordinator, siteId, handler = run } = {}) => {
    const result = await handler({
      routeKey: method + ' /requests',
      requestContext: { authorizer: { jwt: { claims } } },
      body: body === undefined ? undefined : JSON.stringify(body),
      queryStringParameters: siteId === undefined ? undefined : { siteId },
    })
    return { status: result.statusCode, ...JSON.parse(result.body) }
  }
  const post = (body = input, claims) => call('POST', { body, claims })
  const get = siteId => call('GET', { siteId })
  return { db, connect, call, post, get }
}

test('Lambda site allowlist matches the six canonical relief sites, excluding hubs', () => {
  assert.equal(RELIEF_SITES.length, 6)
  assert.deepEqual(siteCities, Object.fromEntries(RELIEF_SITES.map(site => [site.id, site.cityId])))
})

test('40 blankets requested with zero inventory persist across handler instances', async () => {
  const { post, get, call, connect, db } = fixture()
  assert.deepEqual(await get(), { status: 200, requests: [] })
  const { status, request, replay } = await post()
  assert.equal(status, 201)
  assert.equal(replay, false)
  assert.match(request.requestId, /^request-.+/)
  assert.equal(new Date(request.createdAt).toISOString(), request.createdAt)
  assert.deepEqual(request, {
    ...input, requestId: request.requestId, createdAt: request.createdAt,
    cityId: 'delhi', version: 1, createdBy: 'ananya', status: 'OPEN',
    evidenceStatus: 'COORDINATOR_ENTERED', deliveredQuantity: 0, activeCoverageQuantity: 0,
    outstandingQuantity: 40, uncoveredQuantity: 40,
  })
  assert.deepEqual(await call('GET', { handler: connect() }), { status: 200, requests: [request] })
  const stored = await db.getItem({ TableName: table, Key: activeRequestKey(input.siteId) })
  assert.equal(stored.Item.requestId.S, request.requestId)
  assert.ok(!('outstandingQuantity' in stored.Item || 'uncoveredQuantity' in stored.Item))
})

test('coordinator authorization applies to both endpoints and identity cannot come from JSON', async () => {
  const { call, post, get } = fixture()
  for (const method of ['POST', 'GET']) {
    for (const claims of [null, { ...coordinator, token_use: 'id' }, { ...coordinator, client_id: 'wrong' }]) {
      assert.equal((await call(method, { claims, body: input })).status, 401)
    }
    const volunteer = { ...coordinator, 'cognito:groups': '[volunteers]' }
    assert.equal((await call(method, { claims: volunteer, body: input })).status, 403)
  }
  for (const key of ['createdBy', 'status', 'evidenceStatus', 'cityId', 'activeCoverageQuantity', 'deliveredQuantity']) {
    assert.equal((await post({ ...input, [key]: 'forged' })).status, 400)
  }
  assert.deepEqual((await get()).requests, [])
})

test('unknown sites, hubs, invalid quantities and invalid operation IDs never write', async () => {
  const { post, get, call } = fixture()
  for (const siteId of [null, 'park', '__proto__', 'delhi', ...COLLECTION_POINTS.map(hub => hub.id)]) {
    assert.equal((await post({ ...input, siteId })).status, 400)
    assert.equal((await get(siteId)).status, 400)
  }
  for (const requestedQuantity of [undefined, null, '40', 1.5, 0, -2, 100001, true]) {
    assert.equal((await post({ ...input, requestedQuantity })).status, 400)
  }
  for (const clientRequestId of [undefined, null, '', ' ', 'a'.repeat(129), 1, 'x/y']) {
    assert.equal((await post({ ...input, clientRequestId })).status, 400)
  }
  assert.equal((await call('POST')).status, 400)
  assert.deepEqual((await get()).requests, [])
  assert.equal((await post({ ...input, requestedQuantity: 100000 })).status, 201)
})

test('duplicate active site conflicts, with no orphaned operation record or overwritten coverage', async () => {
  const { post, get, db } = fixture()
  const first = await post()
  const other = { ...input, clientRequestId: 'op-2' }
  assert.equal((await post(other)).status, 409)
  assert.deepEqual((await get()).requests, [first.request])
  assert.equal((await post({ ...other, siteId: 'mumbai-kurla' })).request.cityId, 'mumbai')
  assert.deepEqual((await get(input.siteId)).requests, [first.request])
  assert.equal((await get()).requests.length, 2)
  // Other record types at this site must not occupy the active slot or appear in lists.
  await db.putItem({ TableName: table, Item: { ...activeRequestKey(input.siteId), SK: { S: 'EVENT#test' } } })
  assert.deepEqual((await get(input.siteId)).requests, [first.request])
})

test('operation IDs replay only an identical payload from the original coordinator', async () => {
  const { post, get } = fixture()
  const original = await post()
  assert.deepEqual(await post(), { status: 200, request: original.request, replay: true })
  assert.equal((await post({ ...input, requestedQuantity: 41 })).status, 409)
  assert.equal((await post({ ...input, siteId: 'mumbai-worli' })).status, 409)
  assert.equal((await post(input, { ...coordinator, sub: 'another' })).status, 409)
  assert.deepEqual((await get()).requests, [original.request])
})

test('concurrent site and operation conflicts have exactly one winner', async () => {
  for (const change of [{ clientRequestId: 'op-2' }, { siteId: 'mumbai-worli' }, {}]) {
    const { post, get } = fixture()
    const results = await Promise.all([post(), post({ ...input, ...change })])
    const winner = results.find(r => r.status === 201)
    assert.ok(winner)
    const other = results.find(r => r !== winner)
    if (Object.keys(change).length) assert.equal(other.status, 409)
    else assert.deepEqual(other, { status: 200, request: winner.request, replay: true })
    assert.deepEqual((await get()).requests, [winner.request])
  }
})

test('lost commit response is recoverable by an identical retry, with no second write', async () => {
  const { db, post, get } = fixture()
  const transact = db.transactWriteItems
  db.transactWriteItems = async tx => {
    await transact(tx)
    throw new Error('Response lost')
  }
  assert.equal((await post()).status, 503)
  const [original] = (await get()).requests
  db.transactWriteItems = transact
  assert.deepEqual(await post(), { status: 200, request: original, replay: true })
  assert.deepEqual((await get()).requests, [original])
})

test('unexpected storage errors never imply a conflict or success', async () => {
  const { db, post, get } = fixture()
  db.transactWriteItems = async () => { throw new Error('internal detail') }
  const result = await post()
  assert.equal(result.status, 503)
  assert.doesNotMatch(result.message, /internal detail/)
  assert.deepEqual((await get()).requests, [])
  db.getItem = async () => { throw new Error('unavailable') }
  assert.equal((await get()).status, 503)
})
