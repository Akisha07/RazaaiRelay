import { createHash } from 'node:crypto'
import { regionalTasks, regionalPoints, RELIEF_SITE_DATA } from '../backend/places.mjs'
import { activeRequestKey } from '../backend/requests.mjs'
import { seedItem } from '../backend/catalog.mjs'

export const region = 'ap-southeast-2'
export const stack = 'razaai-pickups-demo'
export const tables = {
  TableName: 'razaai-pickups-410c03d0-f9fb-11f1-8e59-02ffc2147a8b',
  ReliefTableName: 'razaai-pickups-demo-Relief-ZRE84O8J8K7O',
}
const S = value => ({ S: value })
const N = value => ({ N: String(value) })
const insert = (TableName, Item) => ({
  Put: { TableName, Item, ConditionExpression: TableName === tables.TableName
    ? 'attribute_not_exists(bundleId)' : 'attribute_not_exists(PK)' },
})
const relief = item => insert(tables.ReliefTableName, item)
const prefix = 'winter26-v1-'
const fixtures = [
  ['delhi-kashmere-gate', 10, 'Outdoors', 1, true, [1, 2, 5, 2, 0]],
  ['delhi-sarita-vihar', 6, 'Partially sheltered', 3, true, [0, 1, 3, 1, 1]],
  ['mumbai-andheri-east', 5, 'Outdoors', 2, true, [1, 0, 2, 2, 0]],
  ['mumbai-kurla', 3, 'Indoors', 15, false, null],
  ['mumbai-worli', 9, 'Partially sheltered', 29, true, [1, 2, 4, 1, 1]],
]
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function batch(name, writes) {
  // The marker commits with the data. Never restore or replace a used bag.
  const marker = { PK: S('DEMO#' + prefix + name), SK: S('APPLIED') }
  return { name, marker, writes: [...writes, relief({ ...marker, digest: S(digest(writes)) })] }
}

export function manifest(anchor = '2026-12-18T13:00:00.000Z') {
  const now = Date.parse(anchor)
  const sites = fixtures.map(([siteId, quantity, exposure, hours, verified, counts]) => {
    const [, , cityId, latitude, longitude, displayName] = RELIEF_SITE_DATA.find(r => r[0] === siteId)
    const client = prefix + siteId
    const requestId = 'request-' + client
    const { PK, SK } = activeRequestKey(siteId)
    const at = now - hours * 3600000
    const common = { requestId: S(requestId), siteId: S(siteId), requestedQuantity: N(quantity), createdBy: S('DEMO coordinator') }
    const request = {
      PK, SK, ...common, cityId: S(cityId), latitude: N(latitude), longitude: N(longitude),
      demo: { BOOL: true }, label: S('DEMO · ' + displayName), createdAt: S(new Date(at).toISOString()),
      clientRequestId: S(client), activeCoverageQuantity: N(0), deliveredQuantity: N(0),
      deliverBy: S(new Date(now + 52 * 3600000).toISOString()),
      status: S('OPEN'), evidenceStatus: S('DEMO'), version: N(1),
    }
    const ageBands = counts ? { unknown: false, band0to5: counts[0], band6to17: counts[1],
      band18to59: counts[2], band60plus: counts[3], notRecorded: counts[4] } : { unknown: true }
    const summary = { peopleLacking: quantity, exposure, reportedAt: at, demo: true }
    const report = { ...summary, siteId, sequence: 1, id: client, reportedBy: 'DEMO reporter',
      reporterRole: 'DEMO reporter', ageBands, verification: 'Unverified', notes: 'DEMO · Fictional training count. No real people or organisations.' }
    const event = (action, details) => {
      const id = client + '-' + action
      return relief({ PK, SK: S('LOG#' + id), data: S(JSON.stringify({ id, action, siteId, demo: true, ...details })) })
    }
    return batch(siteId, [
      relief(request), relief({ PK: S('CREATE_REQUEST#' + client), SK: S('RESULT'), ...common }),
      relief({ PK, SK: S('FIELD#HEAD'), revision: S(client),
        data: S(JSON.stringify({ latest: client, sequence: 1, verified, summary })) }),
      event('observe', { actor: report.reportedBy, role: report.reporterRole, at, report, text: 'DEMO · Reported ' + quantity + ' people lacking blankets' }),
      ...(verified ? [event('verify', { actor: 'DEMO coordinator', role: 'DEMO coordinator', verified: client,
        at: at + 600000, text: 'DEMO · Simulated coordinator review' })] : []),
    ])
  })
  const inventory = batch('inventory', regionalTasks.map(task => {
    const point = regionalPoints.find(p => p.id === task.pointId)
    return insert(tables.TableName, { ...seedItem(task), latitude: N(point.latitude), longitude: N(point.longitude), pointName: S(point.name) })
  }))
  return { region, stack, anchor, tables, points: regionalPoints, batches: [...sites, inventory] }
}

export async function provision(plan, adapter) {
  for (const group of plan.batches) {
    const prior = await adapter.read(group.marker)
    if (prior) {
      if (prior.digest?.S !== group.writes.at(-1).Put.Item.digest.S) throw Error('Different manifest already applied for ' + group.name)
      continue
    }
    await adapter.commit(group.writes)
  }
}
