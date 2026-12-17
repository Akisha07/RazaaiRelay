import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { env } from 'node:process'
import { resolve } from 'node:path'
import { createHandler } from '../backend/service.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'

const table = 'local-bundles'
const client = 'test-client'
const list = 'GET /pickups'
const claim = 'POST /pickups/{taskId}/claim'

// Emulate Gateway's trusted event, not a browser-supplied identity field.
function event(sub, routeKey = claim, taskId = 'pick-001') {
  const claims = { token_use: 'access', client_id: client, sub }
  return { routeKey, pathParameters: { taskId }, requestContext: { authorizer: { jwt: { claims } } } }
}

function memory(items) {
  const find = key => items.find(item => item.bundleId.S === key.bundleId.S)
  return {
    async getItem({ Key }) { return { Item: find(Key) } },
    async updateItem({ Key, ExpressionAttributeValues: values }) {
      const item = find(Key)
      if (item?.state.S !== values[':available'].S || item.owner ||
          item.taskId.S !== values[':task'].S || item.pointId.S !== values[':point'].S ||
          item.blankets.N !== values[':count'].N) {
        const error = new Error()
        error.name = 'ConditionalCheckFailedException'
        throw error
      }
      item.state = values[':claimed']
      item.owner = values[':volunteer']
    },
  }
}

// Optional second pass with real SDK serialization and DynamoDB expression parsing.
// Explicit loopback endpoint and dummy credentials prevent any AWS fallback.
async function fixture(t, items = tasks.map(seedItem)) {
  if (!env.PICKUP_TEST_MODULES) return createHandler(memory(items), table, client)
  const load = createRequire(resolve(env.PICKUP_TEST_MODULES, 'package.json'))
  const server = load('dynalite')({ createTableMs: 0 })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const { DynamoDB, waitUntilTableExists } = load('@aws-sdk/client-dynamodb')
  const db = new DynamoDB({
    endpoint: 'http://127.0.0.1:' + server.address().port, region: 'ap-southeast-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  t.after(() => {
    db.destroy()
    server.close()
  })
  await db.createTable({
    TableName: table,
    AttributeDefinitions: [{ AttributeName: 'bundleId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'bundleId', KeyType: 'HASH' }],
    ProvisionedThroughput: { ReadCapacityUnits: 5, WriteCapacityUnits: 5 },
  })
  await waitUntilTableExists({ client: db, maxWaitTime: 5, minDelay: 1, maxDelay: 2 }, { TableName: table })
  for (const Item of items) await db.putItem({ TableName: table, Item })
  return createHandler(db, table, client)
}

test('read is non-mutating and reports two points and three distinct bundles', async t => {
  const run = await fixture(t)
  const first = await run(event('alice', list))
  assert.equal(first.statusCode, 200)
  assert.deepEqual(first, await run(event('alice', list)))
  const data = JSON.parse(first.body)
  assert.deepEqual(data.collectionPoints.map(p => p.available), [10, 8])
  assert.equal(new Set(data.pickups.map(p => p.bundleId)).size, 3)
  assert.equal(new Set(data.pickups.map(p => p.taskId)).size, 3)
})

test('competing claims give one winner, hide owner, and remove exactly one bundle', async t => {
  const run = await fixture(t)
  const ids = ['alice', 'bob', 'celia']
  const results = await Promise.all(ids.map(id => run(event(id))))
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409, 409])
  const winner = ids[results.findIndex(r => r.statusCode === 200)]
  for (const id of ids) {
    const { body } = await run(event(id, list))
    assert.ok(!body.includes(winner))
    const data = JSON.parse(body)
    assert.equal(data.pickups[0].mine, id === winner)
    assert.deepEqual(data.collectionPoints.map(p => p.available), [4, 8])
  }
})

test('concurrent duplicates and later retry are idempotent', async t => {
  const run = await fixture(t)
  const results = await Promise.all([1, 2, 3].map(() => run(event('alice'))))
  assert.ok(results.every(r => r.statusCode === 200))
  assert.equal(results.filter(r => !JSON.parse(r.body).replay).length, 1)
  assert.equal(JSON.parse((await run(event('alice'))).body).replay, true)
  assert.equal(JSON.parse((await run(event('alice', list))).body).collectionPoints[0].available, 4)
})

test('picked-up bundles cannot be reclaimed even by original volunteer', async t => {
  const items = tasks.map(seedItem)
  items[0].state.S = 'PICKED_UP'
  items[0].owner = { S: 'alice' }
  const run = await fixture(t, items)
  for (const id of ['alice', 'bob']) assert.equal((await run(event(id))).statusCode, 409)
  assert.equal(JSON.parse((await run(event('alice', list))).body).pickups[0].state, 'PICKED_UP')
})

test('reject absent identity, wrong client, ID tokens, body overrides and unknown tasks', async t => {
  const run = await fixture(t)
  for (const routeKey of [list, claim]) {
    assert.equal((await run({ routeKey })).statusCode, 401)
    for (const patch of [{ client_id: 'other' }, { token_use: 'id' }, { sub: '' }]) {
      const request = event('bob', routeKey)
      Object.assign(request.requestContext.authorizer.jwt.claims, patch)
      assert.equal((await run(request)).statusCode, 401)
    }
  }
  assert.equal((await run({ ...event('alice'), body: '{"sub":"bob"}' })).statusCode, 400)
  assert.equal((await run(event('alice', claim, 'missing'))).statusCode, 404)
  assert.equal((await run(event('bob'))).statusCode, 200)
})

test('inconsistent catalog and missing stock fail closed', async t => {
  const item = seedItem(tasks[0])
  item.taskId.S = 'wrong'
  const run = await fixture(t, [item])
  assert.equal((await run(event('alice'))).statusCode, 503)
  assert.equal((await run(event('alice', claim, 'pick-002'))).statusCode, 503)
  assert.equal((await run(event('alice', list))).statusCode, 503)
})
