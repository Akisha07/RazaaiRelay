import { randomUUID } from 'node:crypto'
import { seedItem } from './catalog.mjs'
import { PLACES_CONFIG_KEY } from './places.mjs'

// ACTIVE stays owned by the original provisioning script. Conditional replacement
// of this separate small catalog serializes additions without editing old stock.
const key = { PK: PLACES_CONFIG_KEY.PK, SK: { S: 'FIELD' } }
export async function readIntake(db, table) {
  const { Item } = await db.getItem({ TableName: table, Key: key, ConsistentRead: true })
  if (!Item) return { sites: [], points: [], tasks: [], operations: [] }
  const data = JSON.parse(Item.data.S)
  if (!Array.isArray(data.operations)) throw Error('Invalid field catalog')
  return data
}

export function mergedCatalog(base, field) {
  return Object.fromEntries(['sites', 'points', 'tasks'].map(k => [k, [...(base?.[k] ?? []), ...field[k]]]))
}

const invalid = message => ({ status: 400, message })
const conflict = message => ({ status: 409, message })
const clean = (s, max) => typeof s === 'string' && s.trim() && s.length <= max && !/[<>\p{Cc}]/u.test(s)

export async function intake({ db, reliefTable, table, current, catalog, subject, body, stock, repack = false, siteWrites }) {
  const fields = repack ? ['bundleId', 'pointId', 'bags'] : stock ? ['pointId', 'bags'] : ['type', 'name', 'cityId', 'description', 'latitude', 'longitude']
  if (!/^[a-f0-9-]{36}$/i.test(body.clientRequestId) ||
      Object.keys(body).some(k => k !== 'clientRequestId' && !fields.includes(k))) return invalid('Invalid intake request.')
  const signature = JSON.stringify(fields.map(k => body[k]))
  const prior = current.operations.find(o => o.id === body.clientRequestId)
  if (prior) return prior.subject === subject && prior.signature === signature
    ? { ...prior.result, replay: true } : conflict('This save identifier is already in use.')
  if (current.operations.length >= 80) return conflict('Field catalog limit reached. Contact the operator.')
  const next = structuredClone(current)
  const writes = []
  let result
  if (stock) {
    const point = catalog.points.find(p => p.id === body.pointId)
    const bags = body.bags
    if (!point || !Array.isArray(bags) || !bags.length || bags.length > 10 ||
        bags.some(n => !Number.isSafeInteger(n) || n < 1 || n > 100000)) {
      return invalid('Choose a hub and enter 1–10 whole bag quantities of 1–100,000 each.')
    }
    if (current.tasks.length + bags.length > 60) return conflict('Field bag limit reached. Contact the operator.')
    const parent = repack && catalog.tasks.find(t => t.bundleId === body.bundleId)
    if (repack) {
      if (!parent || parent.pointId !== point.id || bags.length < 2 ||
          bags.reduce((sum, n) => sum + n, 0) !== parent.blankets) {
        return invalid('Enter 2–10 new packages that add up to the original quantity at the same hub.')
      }
      if (current.retired?.[parent.bundleId]) return conflict('This bag was already repacked.')
    }
    const ids = []
    for (const blankets of bags) {
      const code = randomUUID().slice(0, 8).toUpperCase()
      if ([...catalog.tasks, ...next.tasks].some(t => t.code === code)) return conflict('Bag ID collision. Try again.')
      const task = { code, blankets, taskId: 'field-pick-' + code, bundleId: 'field-bag-' + code,
        pointId: point.id, cityId: point.cityId }
      next.tasks.push(task)
      ids.push(task.bundleId)
      writes.push({ Put: { TableName: table, Item: { ...seedItem(task),
        ...(parent && { parentBundleId: { S: parent.bundleId } }) }, ConditionExpression: 'attribute_not_exists(bundleId)' } })
    }
    result = { bundleIds: ids }
    if (parent) {
      const at = new Date().toISOString()
      next.retired ??= {}
      next.retired[parent.bundleId] = { children: ids, at, pointId: parent.pointId, blankets: parent.blankets }
      result.parentBundleId = parent.bundleId
      // This predicate competes with the existing reservation transaction.
      // A draft, approval or any custody transition makes the split fail.
      writes.push({ Update: {
        TableName: table, Key: { bundleId: { S: parent.bundleId } },
        ConditionExpression: '#state = :free AND taskId = :task AND pointId = :point AND blankets = :count ' +
          'AND cityId = :city AND #code = :code AND demo = :demo AND attribute_not_exists(#owner) AND attribute_not_exists(missionId) ' +
          'AND attribute_not_exists(missionState) AND attribute_not_exists(assignmentId) AND attribute_not_exists(claimId) ' +
          'AND attribute_not_exists(pickedUpAt) AND attribute_not_exists(deliveredAt) AND attribute_not_exists(arrivedAt)',
        UpdateExpression: 'SET #state = :retired, repackedAt = :at, repackedBy = :actor, childBundleIds = :ids',
        ExpressionAttributeNames: { '#state': 'state', '#owner': 'owner', '#code': 'code' },
        ExpressionAttributeValues: {
          ':free': { S: 'AVAILABLE' }, ':demo': { BOOL: true }, ':retired': { S: 'REPACKED' }, ':at': { S: at },
          ':actor': { S: subject }, ':ids': { L: ids.map(S => ({ S })) },
          ':task': { S: parent.taskId }, ':city': { S: parent.cityId }, ':code': { S: parent.code },
          ':point': { S: parent.pointId }, ':count': { N: String(parent.blankets) },
        },
      } })
    }
  } else {
    const { type, cityId, latitude, longitude, name, description = '' } = body
    if (!['site', 'point'].includes(type) || !['mumbai', 'delhi'].includes(cityId) ||
        !clean(name, 60) || (description !== '' && !clean(description, 160)) ||
        !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) return invalid('Check location details and coordinates.')
    const area = name.trim()
    if ([...catalog.sites, ...catalog.points].some(p => p.cityId === cityId &&
        (p.areaName || p.area).toLowerCase() === area.toLowerCase())) return conflict('This city already has that location name.')
    const id = cityId + '-' + type + '-' + randomUUID()
    next[type === 'point' ? 'points' : 'sites'].push({ id, areaName: area, cityId, latitude, longitude,
      description: description.trim(), fieldPin: true })
    result = { placeId: id }
    if (siteWrites) writes.push(...siteWrites(id))
  }
  next.operations.push({ id: body.clientRequestId, subject, signature, at: Date.now(), result })
  writes.push({ Put: { TableName: reliefTable, Item: { ...key, data: { S: JSON.stringify(next) } },
    ...(current.operations.length ? { ConditionExpression: '#data = :before',
      ExpressionAttributeNames: { '#data': 'data' }, ExpressionAttributeValues: { ':before': { S: JSON.stringify(current) } } }
      : { ConditionExpression: 'attribute_not_exists(PK)' }) } })
  try {
    await db.transactWriteItems({ TransactItems: writes })
    return result
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error
    return conflict('Inventory or locations changed. Refresh and review before submitting again.')
  }
}
