import { randomUUID } from 'node:crypto'

// Only backend/ is packaged for Lambda. A parity test checks src/geography.js.
export const siteCities = Object.freeze({
  'delhi-chandni-chowk': 'delhi',
  'delhi-kashmere-gate': 'delhi',
  'delhi-sarita-vihar': 'delhi',
  'mumbai-andheri-east': 'mumbai',
  'mumbai-kurla': 'mumbai',
  'mumbai-worli': 'mumbai',
})

const maxQuantity = 100000
const validQuantity = n => Number.isSafeInteger(n) && n > 0 && n <= maxQuantity
const validOperation = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
export const validSite = (id, cities = siteCities) => typeof id === 'string' && Object.hasOwn(cities, id)

export function validateRequest(input, cities = siteCities) {
  if (Object.keys(input).some(key => !['siteId', 'requestedQuantity', 'clientRequestId'].includes(key))) {
    return 'Send only siteId, requestedQuantity and clientRequestId.'
  }
  if (!validSite(input.siteId, cities)) return 'Unknown relief site.'
  if (!validQuantity(input.requestedQuantity)) return 'Request 1 to 100,000 whole blankets.'
  if (!validOperation(input.clientRequestId)) {
    return 'Use 1 to 128 letters, digits, underscores or hyphens for clientRequestId.'
  }
  return null
}

// The site slot can be reused, so coverage writes also match its request ID.
export function activeRequestKey(siteId) {
  return { PK: { S: 'SITE#' + siteId }, SK: { S: 'REQUEST#ACTIVE' } }
}

function operationKey(clientRequestId) {
  return { PK: { S: 'CREATE_REQUEST#' + clientRequestId }, SK: { S: 'RESULT' } }
}

function requestView(item, siteId, cities = siteCities) {
  const requestedQuantity = Number(item.requestedQuantity?.N)
  const activeCoverageQuantity = Number(item.activeCoverageQuantity?.N)
  const deliveredQuantity = Number(item.deliveredQuantity?.N)
  const version = Number(item.version?.N)
  if (item.siteId?.S !== siteId || item.cityId?.S !== cities[siteId] ||
      !item.requestId?.S || !validOperation(item.clientRequestId?.S) ||
      (requestedQuantity !== 0 && !validQuantity(requestedQuantity)) || !Number.isSafeInteger(version) || version < 1 ||
      ![activeCoverageQuantity, deliveredQuantity].every(n => Number.isSafeInteger(n) && n >= 0) ||
      activeCoverageQuantity + deliveredQuantity > requestedQuantity ||
      !item.createdBy?.S || !Number.isFinite(Date.parse(item.createdAt?.S)) ||
      item.status?.S !== 'OPEN' || !(item.evidenceStatus?.S === 'COORDINATOR_ENTERED' ||
        (item.demo?.BOOL && item.evidenceStatus?.S === 'DEMO'))) {
    throw new Error('Inconsistent relief request')
  }
  const outstandingQuantity = Math.max(0, requestedQuantity - deliveredQuantity)
  return {
    ...(item.deliverBy?.S && { deliverBy: item.deliverBy.S }),
    requestId: item.requestId.S, siteId, cityId: item.cityId.S,
    requestedQuantity, activeCoverageQuantity, deliveredQuantity, outstandingQuantity,
    uncoveredQuantity: Math.max(0, outstandingQuantity - activeCoverageQuantity),
    status: item.status.S, version, clientRequestId: item.clientRequestId.S,
    createdAt: item.createdAt.S, createdBy: item.createdBy.S, evidenceStatus: item.evidenceStatus.S,
  }
}

export function requestStore(db, table, getSiteCities = () => siteCities) {
  const read = async Key => (await db.getItem({ TableName: table, Key, ConsistentRead: true })).Item
  const insert = Item => ({
    Put: { TableName: table, Item, ConditionExpression: 'attribute_not_exists(PK)' },
  })

  async function list(siteId) {
    // Six known slots (plus any configured demo slots), no scan of observations or retry records.
    const cities = await getSiteCities()
    const sites = siteId === undefined ? Object.keys(cities) : [siteId]
    const rows = await Promise.all(sites.map(async site => {
      const item = await read(activeRequestKey(site))
      return item && requestView(item, site, cities)
    }))
    return rows.filter(Boolean)
  }

  async function create({ siteId, requestedQuantity, clientRequestId }, subject, linkedWrites) {
    const cities = await getSiteCities()
    const item = {
      ...activeRequestKey(siteId),
      requestId: { S: 'request-' + randomUUID() },
      siteId: { S: siteId }, cityId: { S: cities[siteId] },
      requestedQuantity: { N: String(requestedQuantity) },
      activeCoverageQuantity: { N: '0' }, deliveredQuantity: { N: '0' },
      status: { S: 'OPEN' }, version: { N: '1' },
      clientRequestId: { S: clientRequestId },
      createdAt: { S: new Date().toISOString() }, createdBy: { S: subject },
      evidenceStatus: { S: 'COORDINATOR_ENTERED' },
    }
    const operation = {
      ...operationKey(clientRequestId), requestId: item.requestId, siteId: item.siteId,
      requestedQuantity: item.requestedQuantity, createdBy: item.createdBy,
    }
    await db.transactWriteItems({ TransactItems: [insert(item), insert(operation),
      // Report-based creation already checks and writes this same head.
      ...(linkedWrites ? linkedWrites(item.requestId.S) : [{ ConditionCheck: {
        TableName: table, Key: { PK: item.PK, SK: { S: 'FIELD#HEAD' } },
        ConditionExpression: 'attribute_not_exists(#archived)', ExpressionAttributeNames: { '#archived': 'archived' },
      } }]),
    ] })
    return requestView(item, siteId, cities)
  }

  async function resolveConflict({ siteId, requestedQuantity, clientRequestId }, subject) {
    const operation = await read(operationKey(clientRequestId))
    if (operation && (operation.siteId?.S !== siteId || operation.createdBy?.S !== subject ||
        operation.requestedQuantity?.N !== String(requestedQuantity))) {
      return { message: 'This clientRequestId was already used for a different request.' }
    }
    const [current] = await list(siteId)
    if (!current && (await read({ PK: activeRequestKey(siteId).PK, SK: { S: 'FIELD#HEAD' } }))?.archived) {
      return { message: 'Restore the archived site before opening a request.' }
    }
    if (!current) throw new Error('Cannot confirm request outcome')
    if (!operation) return { message: 'This site already has an open relief request.' }
    if (current.requestId !== operation.requestId?.S || current.clientRequestId !== clientRequestId ||
        current.createdBy !== subject) {
      throw new Error('Inconsistent request retry record')
    }
    return { request: current }
  }

  // Build one transaction item, never a standalone write. Creation supplies
  // the coordinator's version. Cancellation uses the latest persisted version.
  async function coverageChange({ siteId, requestId, expectedRequestVersion }, delta, revisedQuantity) {
    if (!table) throw new Error('Relief table is not configured')
    const Key = activeRequestKey(siteId)
    const item = await read(Key)
    if (!item) return { status: 404, message: 'No relief request exists at this site.' }
    if (item.requestId?.S !== requestId || item.status?.S !== 'OPEN') {
      return { status: 409, message: 'This request is no longer open at the selected site.' }
    }
    const cities = await getSiteCities()
    const request = requestView(item, siteId, cities)
    const { version, requestedQuantity, deliveredQuantity, activeCoverageQuantity } = request
    if (expectedRequestVersion !== undefined && version !== expectedRequestVersion) {
      return { status: 409, message: 'Request changed. Refresh before reserving supplies.', currentVersion: version }
    }
    const next = activeCoverageQuantity + delta
    if (next < 0) return { status: 409, message: 'Request coverage is below this mission’s contribution.' }
    if (revisedQuantity !== undefined && next + deliveredQuantity > revisedQuantity) {
      return { status: 409, message: 'Demand cannot fall below delivered and active coverage. Review unclaimed missions. Claimed and collected bags stay locked.' }
    }
    if (next + deliveredQuantity > requestedQuantity) {
      return { status: 409, message: 'Selected packages exceed uncovered demand.', uncoveredQuantity: request.uncoveredQuantity }
    }
    if (!Number.isSafeInteger(version + 1)) throw new Error('Invalid request version')

    // Compare every input to the bound checked above. Even an out-of-band
    // quantity change without a version bump invalidates this transaction.
    return {
      request,
      write: {
        Update: {
          TableName: table, Key,
          UpdateExpression: 'SET #active = :next, #version = :nextVersion' +
            (revisedQuantity === undefined ? '' : ', #requested = :revised'),
          ConditionExpression: '#id = :id AND #site = :site AND #status = :open AND #version = :version AND #requested = :requested AND #delivered = :delivered AND #active = :active',
          ExpressionAttributeNames: {
            '#id': 'requestId', '#site': 'siteId', '#status': 'status', '#version': 'version',
            '#requested': 'requestedQuantity', '#delivered': 'deliveredQuantity', '#active': 'activeCoverageQuantity',
          },
          ExpressionAttributeValues: {
            ':id': { S: requestId }, ':site': { S: siteId }, ':open': { S: 'OPEN' },
            ':version': item.version, ':requested': item.requestedQuantity,
            ':delivered': item.deliveredQuantity, ':active': item.activeCoverageQuantity,
            ...(revisedQuantity !== undefined && { ':revised': { N: String(revisedQuantity) } }),
            ':next': { N: String(next) }, ':nextVersion': { N: String(version + 1) },
          },
        },
      },
    }
  }

  async function deliveryChange(link, quantity) {
    // Reuse the version and all balance predicates. The delivered credit and
    // active debit share one update, so outstanding falls and uncovered stays put.
    const result = await coverageChange(link, -quantity)
    if (result.status) return result
    const update = result.write.Update
    update.UpdateExpression += ', #delivered = :credited'
    update.ExpressionAttributeValues[':credited'] = { N: String(result.request.deliveredQuantity + quantity) }
    return result
  }

  return { create, list, resolveConflict, coverageChange, deliveryChange }
}
