import { createHandler } from '../backend/service.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'
import { createFakeDb } from '../tests/fakeDynamo.mjs'

import { manifest, tables, provision } from './demo-data.mjs'

export async function createDemoFixture(plan = manifest()) {
  const db = createFakeDb()
  db.createTable(tables.TableName, 'bundleId')
  db.createTable('missions', 'missionId')
  db.createTable(tables.ReliefTableName, 'PK', 'SK')
  for (const task of tasks) await db.putItem({ TableName: tables.TableName, Item: seedItem(task) })
  const handler = createHandler(db, tables.TableName, 'fixture', 'missions', 'staff', tables.ReliefTableName)
  function call(routeKey, body, pathParameters, sub = 'coordinator', queryStringParameters, groups) {
    const claims = { client_id: 'fixture', token_use: 'access', sub }
    if (sub === 'coordinator') claims['cognito:groups'] = '[staff]'
    else if (groups) claims['cognito:groups'] = groups
    else if (sub.startsWith('mumbai')) claims['cognito:groups'] = '[mumbai-volunteers]'
    else if (sub.startsWith('delhi')) claims['cognito:groups'] = '[delhi-volunteers]'
    return handler({ routeKey, body, pathParameters, queryStringParameters, requestContext: { authorizer: { jwt: { claims } } } })
  }


  async function send(route, body, params, user, groups) {
    const res = await call(route, JSON.stringify(body), params, user, undefined, groups)
    if (res.statusCode >= 300) throw Error(route + ' ' + res.statusCode + ' ' + res.body)
    return JSON.parse(res.body)
  }
  async function open(body) {
    const { missionId } = await send('POST /missions', body)
    await send('POST /missions/{missionId}/approve', undefined, { missionId })
    return missionId
  }
  const parkId = await open({ destination: 'park', requirement: 10, taskIds: tasks.map(t => t.taskId) })
  const legacy = 'legacyVolunteer'
  const pickedAt = new Date().toISOString()
  for (const t of tasks) {
    await db.putItem({
      TableName: tables.TableName,
      Item: {
        ...seedItem(t),
        state: { S: 'PICKED_UP' },
        owner: { S: legacy },
        missionId: { S: parkId },
        missionState: { S: 'APPROVED' },
        assignmentId: { S: parkId },
        claimId: { S: 'legacy-claim-' + t.taskId },
        pickedUpAt: { S: pickedAt },
      },
    })
  }
  await send('POST /requests', { siteId: 'delhi-chandni-chowk', requestedQuantity: 1, clientRequestId: 'one' })
  const adapter = {
    read: async Key => (await db.getItem({ TableName: tables.ReliefTableName, Key })).Item,
    commit: TransactItems => db.transactWriteItems({ TransactItems }),
  }
  await provision(plan, adapter)
  const request = async siteId => (await send('GET /requests')).requests.find(r => r.siteId === siteId)
  const siteId = 'delhi-kashmere-gate'
  const { requestId } = await request(siteId)
  const initial = await open({ siteId, requestId, expectedRequestVersion: 1,
    taskIds: ['demo26-pick-D6A', 'demo26-pick-D4B'] })
  return { call, send, adapter, request, open, initial }
}
