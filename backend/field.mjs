import { randomUUID, createHash } from 'node:crypto'
import { validSite, siteCities } from './requests.mjs'

const key = (site, id) => ({ PK: { S: 'SITE#' + site }, SK: { S: id } })
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000
const id = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
const bands = ['band0to5', 'band6to17', 'band18to59', 'band60plus', 'notRecorded']
const invalid = message => ({ status: 400, message })
const conflict = message => ({ status: 409, message })

function validate(input, cities = siteCities) {
  const { action, siteId, clientRequestId, peopleLacking, exposure, notes, ageBands,
    observationId, requestId, expectedRequestVersion, requestedQuantity, cancelMissionIds } = input
  if (!validSite(siteId, cities) || !id(clientRequestId)) return 'Choose a site and supply a valid operation ID.'
  const keys = {
    observe: ['peopleLacking', 'exposure', 'ageBands', 'notes'],
    verify: ['observationId'],
    keep: ['observationId', 'requestId', 'expectedRequestVersion', 'reason'],
    revise: ['observationId', 'requestId', 'expectedRequestVersion', 'requestedQuantity', 'cancelMissionIds', 'deliverBy'],
  }
  if (!Object.hasOwn(keys, action) || typeof action !== 'string' ||
      Object.keys(input).some(k => !['action', 'siteId', 'clientRequestId', ...keys[action]].includes(k))) {
    return 'Unknown field action or unexpected fields.'
  }
  if (input.deliverBy !== undefined && (typeof input.deliverBy !== 'string' ||
      !Number.isFinite(Date.parse(input.deliverBy)) || new Date(input.deliverBy).toISOString() !== input.deliverBy)) {
    return 'Use a valid ISO delivery deadline.'
  }
  if (action === 'observe') {
    if (!count(peopleLacking) || !['Outdoors', 'Partially sheltered', 'Indoors'].includes(exposure) ||
        typeof notes !== 'string' || notes.length > 500) return 'Enter a whole count from 0 to 100,000, shelter and up to 500 characters of notes.'
    if (ageBands?.unknown === true && Object.keys(ageBands).length === 1) return
    if (ageBands?.unknown !== false || Object.keys(ageBands).length !== 6 ||
        !bands.every(k => count(ageBands[k])) || bands.reduce((n, k) => n + ageBands[k], 0) !== peopleLacking) {
      return 'Whole age counts including not recorded must add up to the total, or choose unknown.'
    }
  } else if (action === 'verify') {
    if (!id(observationId)) return 'Choose the current report.'
  } else if (action === 'keep') {
    if (!id(requestId) || !id(observationId) || !Number.isSafeInteger(expectedRequestVersion) ||
        expectedRequestVersion < 1 || typeof input.reason !== 'string' || !input.reason.trim() ||
        input.reason.length > 500) return 'Choose the current report and give a reason for retaining demand.'
  } else if (!id(requestId) || !Number.isSafeInteger(expectedRequestVersion) || expectedRequestVersion < 1 ||
      !count(requestedQuantity) || !(observationId === null || id(observationId)) ||
      !Array.isArray(cancelMissionIds) || cancelMissionIds.length > 3 || !cancelMissionIds.every(id) ||
      new Set(cancelMissionIds).size !== cancelMissionIds.length) return 'Review the request, report and selected missions.'
}

export function fieldStore(db, table, requests, cancellation, isConflict, getSiteCities = () => siteCities) {
  const read = async Key => (await db.getItem({ TableName: table, Key, ConsistentRead: true })).Item
  function activity(siteId, actor, text, details = {}, eventId = randomUUID()) {
    const event = { siteId, actor, text, at: Date.now(), id: eventId, ...details }
    return { Put: { TableName: table, ConditionExpression: 'attribute_not_exists(PK)',
      Item: { ...key(siteId, 'LOG#' + eventId), data: { S: JSON.stringify(event) } } } }
  }

  async function history(siteId) {
    const events = []
    let cursor
    do {
      const page = await db.query({
        TableName: table, ConsistentRead: true, ExclusiveStartKey: cursor,
        Limit: 25,
        KeyConditionExpression: 'PK = :site AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':site': key(siteId, '').PK, ':prefix': { S: 'LOG#' } },
      })
      events.push(...page.Items.map(row => JSON.parse(row.data.S)))
      cursor = page.LastEvaluatedKey
    } while (cursor)
    const verified = new Map(events.filter(e => e.verified).map(e => [e.verified, e]))
    const observations = events.filter(e => e.report).map(({ report }) => {
      const check = verified.get(report.id)
      return check ? { ...report, verification: 'Verified', verifiedBy: check.actor, verifiedAt: check.at } : report
    }).sort((a, b) => b.sequence - a.sequence)
    return { observations, events: events.sort((a, b) => b.at - a.at) }
  }

  async function list(site) {
    const cities = await getSiteCities()
    const rows = await Promise.all((site ? [site] : Object.keys(cities)).map(history))
    return { observations: rows.flatMap(r => r.observations), events: rows.flatMap(r => r.events) }
  }

  async function save(input, actor, coordinator) {
    const cities = await getSiteCities()
    const problem = validate(input, cities)
    if (problem) return invalid(problem)
    const { siteId, action, observationId, clientRequestId, requestedQuantity, cancelMissionIds } = input
    if (!coordinator && action !== 'observe') return { status: 403, message: 'Coordinator approval required.' }
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const replay = async () => {
      const item = await read(key(siteId, 'LOG#' + clientRequestId))
      if (!item) return null
      const event = JSON.parse(item.data.S)
      return event.actor === actor && event.fingerprint === fingerprint
        ? { status: 200, replay: true } : conflict('Operation ID already used.')
    }
    const previous = await replay()
    if (previous) return previous
    // Serialize report changes and decisions against the same latest evidence.
    const Key = key(siteId, 'FIELD#HEAD')
    const old = await read(Key)
    const head = old ? JSON.parse(old.data.S) : { sequence: 0, latest: null }
    const writes = []
    const details = { action, fingerprint, role: coordinator ? 'Coordinator' : 'Volunteer' }
    let text
    if (action === 'observe') {
      const { peopleLacking, exposure, notes, ageBands } = input
      head.sequence++
      head.latest = randomUUID()
      head.verified = false
      details.report = { id: head.latest, sequence: head.sequence, siteId, reportedBy: actor, reporterRole: details.role,
        reportedAt: Date.now(), peopleLacking, exposure, notes, ageBands, verification: 'Unverified' }
      head.summary = { peopleLacking, exposure, reportedAt: details.report.reportedAt }
      text = 'Reported ' + peopleLacking + ' people lacking blankets · ' + exposure
    } else {
      if (head.latest !== observationId) return conflict('Field evidence changed. Refresh and review the latest report.')
      if (action === 'verify') {
        if (head.verified) return conflict('Report already verified.')
        head.verified = true
        details.verified = observationId
        text = 'Coordinator verified report ' + head.sequence
      } else if (action === 'keep') {
        const change = await requests.coverageChange(input, 0)
        if (change.status) return change
        writes.push(change.write)
        Object.assign(details, { observationId, requestId: input.requestId, version: change.request.version + 1 })
        text = 'Kept request at ' + change.request.requestedQuantity + ' · ' + input.reason.trim()
      } else {
        let released = 0
        const contributions = []
        for (const missionId of cancelMissionIds) {
          const result = await cancellation(missionId, actor)
          if (result.status || result.link?.requestId !== input.requestId || result.link?.siteId !== siteId) {
            return conflict('Mission locked, changed or linked elsewhere. Refresh before adjusting.')
          }
          writes.push(...result.writes)
          contributions.push(result.link.missionCoverageQuantity)
          released += result.link.missionCoverageQuantity
        }
        const change = await requests.coverageChange(input, -released, requestedQuantity)
        if (change.status) return change
        const before = change.request
        const afterCoverage = before.activeCoverageQuantity + before.deliveredQuantity - released
        if (contributions.some(n => afterCoverage + n <= requestedQuantity)) {
          return invalid('Review the selection. One or more cancellations are unnecessary.')
        }
        const deadlineChanged = input.deliverBy !== undefined && input.deliverBy !== before.deliverBy
        if (deadlineChanged) {
          if (Date.parse(input.deliverBy) <= Date.now()) return invalid('Choose a future delivery deadline.')
          const update = change.write.Update
          update.UpdateExpression += ', #deadline = :deadline'
          update.ExpressionAttributeNames['#deadline'] = 'deliverBy'
          update.ExpressionAttributeValues[':deadline'] = { S: input.deliverBy }
          details.previousDeadline = before.deliverBy ?? null
          details.deliverBy = input.deliverBy
        }
        if (before.requestedQuantity === requestedQuantity && !deadlineChanged) return invalid('Enter a different count or deadline.')
        writes.push(change.write)
        Object.assign(details, { requestId: input.requestId, observationId, cancelMissionIds,
          before: before.requestedQuantity, after: requestedQuantity, released, version: before.version + 1 })
        text = 'Approved demand ' + before.requestedQuantity + ' → ' + requestedQuantity +
          (deadlineChanged ? ' · deliver by ' + input.deliverBy : '') +
          (released ? ' · cancelled ' + cancelMissionIds.length + ' mission(s), freed ' + released + ' blankets' : '')
      }
    }
    writes.push({ Put: {
      TableName: table, Item: { ...Key, data: { S: JSON.stringify(head) }, revision: { S: randomUUID() } },
      ...(old ? { ConditionExpression: '#rev = :old', ExpressionAttributeNames: { '#rev': 'revision' },
        ExpressionAttributeValues: { ':old': old.revision } } : { ConditionExpression: 'attribute_not_exists(PK)' }),
    } }, activity(siteId, actor, text, details, clientRequestId))
    try {
      await db.transactWriteItems({ TransactItems: writes })
      return { status: 200, replay: false }
    } catch (error) {
      if (!isConflict(error)) throw error
      return await replay() ?? conflict('Evidence, request or custody changed. Refresh and review again.')
    }
  }
  // Only aggregate context is returned to volunteers. Never return identities,
  // free-text notes or history through the pickup endpoint.
  async function latest(site) {
    const row = await read(key(site, 'FIELD#HEAD'))
    if (!row) return null
    const head = JSON.parse(row.data.S)
    if (!head.latest) return null
    const report = head.summary ?? (await history(site)).observations.find(o => o.id === head.latest)
    if (!report) return null
    const { peopleLacking, exposure, reportedAt, demo } = report
    return { peopleLacking, exposure, reportedAt, demo: Boolean(demo), verified: head.verified }
  }
  return { list, save, activity, latest }
}
