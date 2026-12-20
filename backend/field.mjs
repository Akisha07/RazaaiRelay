import { randomUUID, createHash } from 'node:crypto'
import { activeRequestKey, validSite, siteCities } from './requests.mjs'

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
    archive: [], restore: [],
    observe: ['peopleLacking', 'exposure', 'ageBands', 'notes'],
    verify: ['observationId', 'reason'],
    reject: ['observationId', 'reason'],
    create: ['observationId'],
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
  if (action === 'archive' || action === 'restore') return
  if (action === 'observe') {
    if (!count(peopleLacking) || !['Outdoors', 'Partially sheltered', 'Indoors'].includes(exposure) ||
        typeof notes !== 'string' || notes.length > 500) return 'Enter a whole count from 0 to 100,000, shelter and up to 500 characters of notes.'
    if (ageBands?.unknown === true && Object.keys(ageBands).length === 1) return
    if (ageBands?.unknown !== false || Object.keys(ageBands).length !== 6 ||
        !bands.every(k => count(ageBands[k])) || bands.reduce((n, k) => n + ageBands[k], 0) !== peopleLacking) {
      return 'Whole age counts including not recorded must add up to the total, or choose unknown.'
    }
  } else if (['verify', 'reject', 'create'].includes(action)) {
    if ((action === 'reject' || input.reason !== undefined) &&
        (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500)) return 'Give a reason up to 500 characters.'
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
    const rejected = new Map(events.filter(e => e.action === 'reject').map(e => [e.observationId, e]))
    const observations = events.filter(e => e.report).map(({ report }) => {
      const rejection = rejected.get(report.id)
      if (rejection) return { ...report, verification: 'Rejected', reason: rejection.reason, reviewedBy: rejection.actor }
      const check = verified.get(report.id)
      return check ? { ...report, verification: 'Verified', reason: check.reason, verifiedBy: check.actor, verifiedAt: check.at } : report
    }).sort((a, b) => b.sequence - a.sequence)
    return { observations, events: events.sort((a, b) => b.at - a.at) }
  }

  async function list(site) {
    const cities = await getSiteCities()
    const rows = await Promise.all((site ? [site] : Object.keys(cities)).map(history))
    const proposals = site ? [] : (await history('#PROPOSALS')).events
    const decisions = new Map(proposals.filter(e => e.proposalId).map(e => [e.proposalId, e]))
    return { proposals: proposals.filter(e => e.location).map(e => ({ ...e, decision: decisions.get(e.id) })),
      observations: rows.flatMap(r => r.observations), events: rows.flatMap(r => r.events) }
  }

  // Proposals live outside the approved site catalog. A single conditional
  // decision competes with every approval or rejection of the same proposal.
  async function proposal(input, actor, coordinator, register) {
    const { action, clientRequestId, proposalId, reason, location, ...values } = input
    const box = '#PROPOSALS'
    if (!id(clientRequestId)) return invalid('Invalid operation ID.')
    if (action === 'propose') {
      const { name, cityId, latitude, longitude } = location ?? {}
      if (!['delhi', 'mumbai'].includes(cityId) || typeof name !== 'string' || !name.trim() ||
          name.length > 60 || /[<>\p{Cc}]/u.test(name) || !Number.isFinite(latitude) ||
          Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
          Object.keys(location).length !== 4 || proposalId !== undefined || reason !== undefined) return invalid('Check name, city and coordinates.')
      const problem = validate({ ...values, action: 'observe', clientRequestId, siteId: 'candidate' }, { candidate: cityId })
      if (problem || 'siteId' in values) return invalid(problem || 'A proposal cannot assign a site.')
      const details = { location, values, role: coordinator ? 'Coordinator' : 'Volunteer' }
      const entry = activity(box, actor, 'Proposed location', details, clientRequestId)
      try {
        await db.transactWriteItems({ TransactItems: [entry] })
      } catch (error) {
        if (!isConflict(error)) throw error
        const old = await read(key(box, 'LOG#' + clientRequestId))
        const event = old && JSON.parse(old.data.S)
        if (event?.actor !== actor || JSON.stringify([event.location, event.values]) !== JSON.stringify([location, values])) {
          return conflict('Proposal changed. Review before submitting again.')
        }
      }
      return { status: 200 }
    }
    if (!coordinator) return { status: 403, message: 'Coordinator approval required.' }
    if (!id(proposalId) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) return invalid('Select a proposal and enter a reason.')
    const item = await read(key(box, 'LOG#' + proposalId))
    const source = item && JSON.parse(item.data.S)
    if (!source?.location) return conflict('Proposal unavailable.')
    const decision = placeId => activity(box, actor, action, { reason, proposalId, placeId }, 'decision#' + proposalId)
    if (action === 'rejectSite') {
      try {
        await db.transactWriteItems({ TransactItems: [decision()] })
        return { status: 200 }
      } catch (error) {
        if (!isConflict(error)) throw error
        return conflict('Proposal already reviewed.')
      }
    }
    const result = await register({ ...source.location, type: 'site', clientRequestId }, siteId => {
      const report = { ...source.values, siteId, sequence: 1, id: randomUUID(), reportedAt: source.at,
        reportedBy: source.actor, reporterRole: source.role, verification: 'Unverified' }
      return [decision(siteId), activity(siteId, source.actor, 'Original location report', {
        action: 'observe', role: source.role, report, proposalId, at: source.at }),
        activity(siteId, actor, 'Location approved · ' + reason, { role: 'Coordinator', proposalId }),
        { Put: { TableName: table, ConditionExpression: 'attribute_not_exists(PK)', Item: {
          ...key(siteId, 'FIELD#HEAD'), revision: { S: randomUUID() },
          data: { S: JSON.stringify({ latest: report.id, sequence: 1, verified: false, summary: { peopleLacking: report.peopleLacking, exposure: report.exposure, reportedAt: report.reportedAt } }) },
        } } }]
    })
    return { status: 200, ...result }
  }

  async function save(input, actor, coordinator, register) {
    if (['propose', 'approveSite', 'rejectSite'].includes(input.action)) return proposal(input, actor, coordinator, register)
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
    if (old?.archived && action !== 'restore') return conflict('This site is archived. Restore it before making changes.')
    if (action === 'archive') {
      // A linked draft must reserve positive uncovered demand. Lock the
      // request snapshot (or its absence) while switching the field head.
      const [request] = await requests.list(siteId)
      if (request?.activeCoverageQuantity) return conflict('Active missions or bags in custody must be resolved before archiving.')
      if (request && request.requestedQuantity !== request.deliveredQuantity) return conflict('Uncovered demand remains. Review the blanket request before archiving.')
      writes.push({ ConditionCheck: {
        TableName: table, Key: activeRequestKey(siteId),
        ...(request ? { ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: { ':v': { N: String(request.version) } } }
          : { ConditionExpression: 'attribute_not_exists(PK)' }),
      } })
      text = 'Site archived'
    } else if (action === 'restore') {
      if (!old?.archived) return conflict('This site is already active.')
      text = 'Site restored'
    } else if (action === 'observe') {
      const { peopleLacking, exposure, notes, ageBands } = input
      head.sequence++
      head.latest = randomUUID()
      head.rejected = false
      head.verified = false
      details.report = { id: head.latest, sequence: head.sequence, siteId, reportedBy: actor, reporterRole: details.role,
        reportedAt: Date.now(), peopleLacking, exposure, notes, ageBands, verification: 'Unverified' }
      head.summary = { peopleLacking, exposure, reportedAt: details.report.reportedAt }
      text = 'Reported ' + peopleLacking + ' people lacking blankets · ' + exposure
    } else {
      if (head.latest !== observationId) return conflict('Field evidence changed. Refresh and review the latest report.')
      if (action === 'create') {
        if (!head.verified || !head.summary?.peopleLacking) return conflict('Verify a positive current count first.')
      } else if (action === 'verify' || action === 'reject') {
        if (head.rejected) return conflict('Report already rejected.')
        if (head.verified) return conflict('Report already verified.')
        head.verified = action === 'verify'
        head.rejected = !head.verified
        details.observationId = observationId
        if (input.reason) details.reason = input.reason.trim()
        if (head.verified) details.verified = observationId
        text = (head.verified ? 'Coordinator verified report ' : 'Coordinator rejected report ') + head.sequence +
          (details.reason ? ' · ' + details.reason : '')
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
      TableName: table, Item: { ...Key, ...(action === 'archive' && { archived: { BOOL: true } }), data: { S: JSON.stringify(head) }, revision: { S: randomUUID() } },
      ...(old ? { ConditionExpression: '#rev = :old', ExpressionAttributeNames: { '#rev': 'revision' },
        ExpressionAttributeValues: { ':old': old.revision } } : { ConditionExpression: 'attribute_not_exists(PK)' }),
    } })
    try {
      if (action === 'create') {
        const quantity = head.summary.peopleLacking
        await requests.create({ siteId, requestedQuantity: quantity, clientRequestId }, actor, requestId => [
          ...writes, activity(siteId, actor, 'Approved request · ' + quantity + ' blankets',
            { ...details, observationId, requestId, after: quantity, version: 1 }, clientRequestId),
        ])
      } else {
        writes.push(activity(siteId, actor, text, details, clientRequestId))
        await db.transactWriteItems({ TransactItems: writes })
      }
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
    if (!head.latest || head.rejected) return null
    const report = head.summary ?? (await history(site)).observations.find(o => o.id === head.latest)
    if (!report) return null
    const { peopleLacking, exposure, reportedAt, demo } = report
    return { peopleLacking, exposure, reportedAt, demo: Boolean(demo), verified: head.verified }
  }
  async function archivedIds() {
    const ids = Object.keys(await getSiteCities())
    const heads = await Promise.all(ids.map(site => read(key(site, 'FIELD#HEAD'))))
    return ids.filter((_, i) => heads[i]?.archived?.BOOL)
  }
  async function approvalGuard(site) {
    const Key = key(site, 'FIELD#HEAD')
    const row = await read(Key)
    if (!row) {
      return {
        blocked: false,
        check: { ConditionCheck: { TableName: table, Key, ConditionExpression: 'attribute_not_exists(PK)' } },
      }
    }
    const head = JSON.parse(row.data.S)
    if (head.latest && !head.rejected && !head.verified) {
      return { blocked: true }
    }
    return {
      blocked: false,
      check: row.revision?.S
        ? {
            ConditionCheck: {
              TableName: table,
              Key,
              ConditionExpression: '#rev = :rev',
              ExpressionAttributeNames: { '#rev': 'revision' },
              ExpressionAttributeValues: { ':rev': row.revision },
            },
          }
        : {
            ConditionCheck: {
              TableName: table,
              Key,
              ConditionExpression: '#data = :data AND attribute_not_exists(#rev)',
              ExpressionAttributeNames: { '#data': 'data', '#rev': 'revision' },
              ExpressionAttributeValues: { ':data': row.data },
            },
          },
    }
  }
  return { list, save, activity, latest, archivedIds, approvalGuard }
}
