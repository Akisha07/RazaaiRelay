import { intake, readIntake, mergedCatalog } from './intake.mjs'
import { loadConfiguredPlaces, resolvePlaces } from './places.mjs'
import { checkArrival, evidenceView } from './arrival.mjs'
import { destinationWrites, labelCode, missionGuard } from './handoff.mjs'
import { fieldStore } from './field.mjs'
import { randomUUID } from 'node:crypto'
import { points as legacyPoints, tasks as legacyTasks } from './catalog.mjs'
import { requestStore, validateRequest, validSite } from './requests.mjs'

const BUNDLE_STATES = ['AVAILABLE', 'CLAIMED', 'PICKED_UP', 'DELIVERED']
const MISSION_STATES = ['DRAFT', 'APPROVED', 'CANCELLED']
const MISSION_PHASES = ['DRAFT', 'APPROVED']

function reply(statusCode, data) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(data),
  }
}

// Only a confirmed condition failure is safe to present as a state change.
// Missing reasons or mixed service/validation errors retain the 503 path.
function conditionalConflict(error) {
  if (error.name === 'ConditionalCheckFailedException') return true
  const reasons = error.CancellationReasons
  return error.name === 'TransactionCanceledException' && Array.isArray(reasons) &&
    reasons.some(reason => reason?.Code === 'ConditionalCheckFailed') &&
    reasons.every(reason => ['None', 'ConditionalCheckFailed'].includes(reason?.Code))
}

function missionConflict(error) {
  if (conditionalConflict(error) || error.name === 'TransactionConflictException') return true
  const reasons = error.CancellationReasons
  return error.name === 'TransactionCanceledException' && Array.isArray(reasons) &&
    reasons.some(reason => reason?.Code === 'TransactionConflict') &&
    reasons.every(reason => ['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(reason?.Code))
}

// The six canonical site IDs are city-prefixed locality names. Only format
// the validated, persisted site, never free text from a linked mission POST.
function siteDestination(siteId, sites = []) {
  const custom = sites.find(s => s.id === siteId)
  if (custom) return custom.areaName + ', ' + custom.cityName
  const [city, ...area] = siteId.split('-').map(word => word[0].toUpperCase() + word.slice(1))
  return area.join(' ') + ', ' + city
}

function jsonBody(event) {
  if (!event.body) return { error: 'A JSON body is required.' }
  let raw = event.body
  if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8')
  try {
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { error: 'Body must be a JSON object.' }
    }
    return { value }
  } catch {
    return { error: 'Body must be valid JSON.' }
  }
}

// Each offer can win once. Legacy offers are scoped by (taskId, missionId)
// until first claimed. A release always creates a fresh offer, even in-place.
function assignmentOf(item) {
  return item.assignmentId === undefined ? item.missionId?.S : item.assignmentId.S
}

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 && id.trim() === id
}

function pickupBody(event, action) {
  const parsed = jsonBody(event)
  if (parsed.error) return parsed
  const fields = ['assignmentId']
  if (action !== 'claim') fields.push('claimId')
  if (action === 'deliver' || action === 'arrive') fields.push('labelCode', 'missionId')
  if (action === 'arrive') fields.push('method', 'position')
  if (action === 'complete') fields.push('bundleId', 'missionId', 'collectionMethod')
  if (action === 'release' || action === 'problem') fields.push('reason')
  const body = parsed.value
  if (Object.keys(body).some(key => !fields.includes(key)) ||
      !validId(body.assignmentId) || (action !== 'claim' && !validId(body.claimId))) {
    return { error: 'Invalid pickup identity. Refresh to review the current assignment.' }
  }
  return parsed
}

// The catalog is the authoritative physical inventory: one task per indivisible
// bundle. Extra mission attributes are only valid in the shapes the mission
// workflow writes together, so torn or foreign records fail closed.
function checkItem(task, item) {
  const state = item?.state?.S
  const phase = item?.missionState?.S
  const mission = item?.missionId?.S
  if (item?.taskId?.S !== task.taskId || item.bundleId?.S !== task.bundleId ||
      item.pointId?.S !== task.pointId || item.blankets?.N !== String(task.blankets) ||
      (task.cityId && (item.cityId?.S !== task.cityId || item.code?.S !== task.code || !item.demo?.BOOL)) ||
      !BUNDLE_STATES.includes(state) ||
      (item.arrivedAt && (!['PICKED_UP', 'DELIVERED'].includes(state) || item.arrivedBy?.S !== item.owner?.S)) ||
      (state === 'DELIVERED' ? (!item.owner?.S || !item.claimId || !item.assignmentId || phase !== 'APPROVED' ||
        !item.deliveryDestination?.S || item.deliveredBy?.S !== item.owner.S ||
        !Number.isFinite(Date.parse(item.deliveredAt?.S)) || !Number.isFinite(Date.parse(item.pickedUpAt?.S)))
        : Boolean(item.deliveredAt || item.deliveredBy || item.deliveryDestination || item.deliverySiteId)) ||
      (item.assignmentId && (!mission || !validId(item.assignmentId.S))) ||
      (item.claimId && (!validId(item.claimId.S) || state === 'AVAILABLE' || !item.owner?.S)) ||
      (state === 'AVAILABLE' && item.owner) || (state === 'CLAIMED' && !item.owner?.S) ||
      ((item.missionId || item.missionState) && (!mission || !MISSION_PHASES.includes(phase))) ||
      (phase === 'DRAFT' && state !== 'AVAILABLE')) {
    throw new Error('Missing or inconsistent inventory')
  }
  return state
}

// API Gateway HTTP API v2 serializes JWT array claims as bracketed strings
// such as "[coordinators]" or "[coordinators other]", while other callers
// may pass a native array, JSON array string, or comma-separated string.
function parseGroups(rawGroups) {
  if (Array.isArray(rawGroups)) {
    return rawGroups.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
  }
  if (typeof rawGroups !== 'string') return []
  const trimmed = rawGroups.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
      }
    } catch {
      // Fall through to bracketed space/comma-delimited parsing.
    }
    if (!trimmed.endsWith(']')) return []
    return trimmed.slice(1, -1).split(/[\s,]+/).map(item => item.trim()).filter(Boolean)
  }
  return trimmed.split(/[\s,]+/).map(item => item.trim()).filter(Boolean)
}

const VALID_CITIES = ['mumbai', 'delhi']
const CITY_GROUP_MAP = {
  'mumbai-volunteers': 'mumbai',
  'volunteer-mumbai': 'mumbai',
  'city-mumbai': 'mumbai',
  'delhi-volunteers': 'delhi',
  'volunteer-delhi': 'delhi',
  'city-delhi': 'delhi',
}

function resolveVolunteerAccess(claims, groups) {
  const cities = new Set()
  let invalid = false
  for (const g of groups) {
    if (Object.hasOwn(CITY_GROUP_MAP, g)) {
      cities.add(CITY_GROUP_MAP[g])
    } else if (/^(?:city|volunteer)-|-(?:volunteers?|city)$/i.test(g)) {
      invalid = true
    }
  }
  if (claims && Object.hasOwn(claims, 'custom:city')) {
    const raw = typeof claims['custom:city'] === 'string' ? claims['custom:city'].trim().toLowerCase() : ''
    if (VALID_CITIES.includes(raw)) cities.add(raw)
    else if (raw) invalid = true
  }
  if (invalid) return { authorized: false, city: null, reason: 'Invalid city assignment on your volunteer account.' }
  if (cities.size > 1) return { authorized: false, city: null, reason: 'Conflicting city assignments on your volunteer account.' }
  if (cities.size === 0) return { authorized: false, city: null, reason: 'No assigned city on your volunteer account. Contact a coordinator.' }
  return { authorized: true, city: [...cities][0], reason: null }
}

function safeDisplayClaim(claims) {
  const name = typeof claims?.name === 'string' ? claims.name.trim() : ''
  return name && name.length <= 80 && !/[<>\p{Cc}]/u.test(name) ? name : null
}

export function createHandler(db, table, clientId, missionsTable = null, coordinatorGroup = null, reliefTable = null, arrivalRadius = 150) {
  const key = task => ({ TableName: table, Key: { bundleId: { S: task.bundleId } } })
  const read = async task => (await db.getItem({ ...key(task), ConsistentRead: true })).Item
  const readMission = async missionId => (await db.getItem({
    TableName: missionsTable, Key: { missionId: { S: missionId } }, ConsistentRead: true,
  })).Item

  // One page stays under the table's per-request read cap; the missions table
  // only ever holds mission records, so a plain scan is enough to list them.
  // Strongly consistent so a just-created mission always shows up in the
  // coordinator's immediate refresh.
  async function scanMissions() {
    const items = []
    let exclusiveStartKey
    do {
      const page = await db.scan({
        TableName: missionsTable,
        Limit: 10,
        ConsistentRead: true,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      })
      items.push(...(page.Items ?? []))
      exclusiveStartKey = page.LastEvaluatedKey
    } while (exclusiveStartKey && items.length < 500)
    return items
  }

  function scopedServices(catalog, retired) {
    const tasks = reliefTable ? [...legacyTasks, ...catalog.tasks] : legacyTasks
    const points = reliefTable ? [...legacyPoints, ...catalog.points] : legacyPoints
    const siteCitiesMap = catalog.siteCities
    const sites = catalog.sites
    const requests = requestStore(db, reliefTable, () => siteCitiesMap)

    async function readBundle(task) {
      const item = await read(task)
      return { task, item, state: checkItem(task, item) }
    }

    // Mission records only reference catalog tasks, and every stored field must
    // still match the catalog, so a mission can never promise a bundle that does
    // not exist or that changed shape.
    function missionTaskList(missionItem) {
      const stored = missionItem?.tasks?.L
      if (!Array.isArray(stored) || stored.length < 1) throw new Error('Inconsistent mission record')
      const seen = new Set()
      return stored.map(entry => {
        const task = tasks.find(candidate => candidate.taskId === entry?.M?.taskId?.S)
        if (!task || entry.M.bundleId?.S !== task.bundleId || entry.M.pointId?.S !== task.pointId ||
            entry.M.blankets?.N !== String(task.blankets) || seen.has(task.taskId)) {
          throw new Error('Inconsistent mission record')
        }
        seen.add(task.taskId)
        return task
      })
    }

    function missionLink(item) {
      if (!item.requestId && !item.siteId && !item.missionCoverageQuantity) return null
      const requestId = item.requestId?.S
      const siteId = item.siteId?.S
      const missionCoverageQuantity = Number(item.missionCoverageQuantity?.N)
      if (!validId(requestId) || !validSite(siteId, siteCitiesMap) || item.destination?.S !== siteDestination(siteId, sites) ||
          missionCoverageQuantity !== missionTaskList(item).reduce((sum, task) => sum + task.blankets, 0)) {
        throw new Error('Inconsistent mission linkage')
      }
      return { requestId, siteId, missionCoverageQuantity }
    }

    function missionView(missionItem, rows) {
      const state = missionItem?.state?.S
      const requirement = Number(missionItem?.requirement?.N)
      if (!MISSION_STATES.includes(state) || !Number.isSafeInteger(requirement) || requirement < 1) {
        throw new Error('Inconsistent mission record')
      }
      const byBundle = new Map(rows.map(row => [row.task.bundleId, row]))
      const view = state === 'CANCELLED' ? [] : missionTaskList(missionItem).map(task => {
        const row = byBundle.get(task.bundleId)
        if (!row) throw new Error('Inconsistent mission record')
        return {
          taskId: task.taskId, bundleId: task.bundleId, pointId: task.pointId,
          blankets: task.blankets, state: row.state, owner: row.item.owner?.S ?? null,
          ...(row.item.ownerName?.S && { ownerName: row.item.ownerName.S }),
          labelCode: labelCode(missionItem, task),
          ...evidenceView(row.item),
          issue: row.item.issue?.S, issueAt: row.item.issueAt?.S,
          pickedUpAt: row.item.pickedUpAt?.S ?? null,
          arrivedAt: row.item.arrivedAt?.S ?? null,
          deliveredAt: row.item.deliveredAt?.S ?? null, deliveredBy: row.item.deliveredBy?.S ?? null,
          ...(row.item.deliveredByName?.S && { deliveredByName: row.item.deliveredByName.S }),
          recoveryReason: row.item.recoveryReason?.S ?? null, recoveryAt: row.item.recoveryAt?.S ?? null,
          ...(row.item.previousDestination?.S && {
            previousDestination: row.item.previousDestination.S,
            previousDestinationAt: row.item.previousDestinationAt?.S ?? null,
          }),
        }
      })
      return {
        missionId: missionItem.missionId?.S,
        ...missionLink(missionItem),
        destination: missionItem.destination?.S,
        requirement,
        state,
        createdBy: missionItem.createdBy?.S ?? null,
        createdAt: missionItem.createdAt?.S ?? null,
        approvedBy: missionItem.approvedBy?.S ?? null,
        approvedAt: missionItem.approvedAt?.S ?? null,
        cancelledAt: missionItem.cancelledAt?.S ?? null,
        tasks: view,
        progress: {
          total: view.length,
          available: state === 'APPROVED' ? view.filter(task => task.state === 'AVAILABLE').length : 0,
          claimed: view.filter(task => task.state !== 'AVAILABLE').length,
          delivered: view.filter(task => task.state === 'DELIVERED').length,
          pickedUp: view.filter(task => task.state === 'PICKED_UP').length,
          committed: view.reduce((sum, task) => sum + task.blankets, 0),
        },
      }
    }

    async function loadMission(missionItem) {
      const rows = await Promise.all(missionTaskList(missionItem).map(readBundle))
      return missionView(missionItem, rows)
    }

    // Collection-point stock counted from DynamoDB, never from local state.
    // Buckets are exclusive: available, reserved (draft mission), approved,
    // claimed and picked up always sum to the point's total.
    function inventoryView(rows) {
      const blankets = group => group.reduce((sum, row) => sum + row.task.blankets, 0)
      return points.filter(point => !point.cityId || point.fieldPin || rows.some(r => r.task.pointId === point.id)).map(point => {
        const atPoint = rows.filter(row => row.task.pointId === point.id)
        const phase = row => row.item.missionState?.S
        return {
          ...point,
          total: blankets(atPoint),
          available: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && !phase(row))),
          reserved: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && phase(row) === 'DRAFT')),
          approved: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && phase(row) === 'APPROVED')),
          claimed: blankets(atPoint.filter(row => row.state === 'CLAIMED')),
          delivered: blankets(atPoint.filter(row => row.state === 'DELIVERED')),
          pickedUp: blankets(atPoint.filter(row => row.state === 'PICKED_UP')),
        }
      })
    }

    function optionsView(rows) {
      return rows.map(row => ({
        ...(row.task.cityId && { cityId: row.task.cityId }),
        taskId: row.task.taskId,
        bundleId: row.task.bundleId,
        pointId: row.task.pointId,
        blankets: row.task.blankets,
        state: row.state,
        ...(row.item.ownerName?.S && { ownerName: row.item.ownerName.S }),
        ...(row.item.parentBundleId && { parentBundleId: row.item.parentBundleId.S }),
        missionState: row.item.missionState?.S ?? null,
        ...(row.item.previousDestination?.S && {
          previousDestination: row.item.previousDestination.S,
          previousDestinationAt: row.item.previousDestinationAt?.S ?? null,
        }),
      }))
    }

    async function cancellation(missionId, subject) {
      const missionItem = await readMission(missionId)
      if (!missionItem) return { status: 404, message: 'Unknown mission.' }
      const phase = missionItem.state?.S
      const link = missionLink(missionItem)
      if (phase === 'CANCELLED') return { status: 200, cancelled: true, replay: true, missionId, ...link }
      if (!['DRAFT', 'APPROVED'].includes(phase)) throw new Error('Inconsistent mission record')
      const rows = await Promise.all(missionTaskList(missionItem).map(readBundle))
      if (rows.some(row => row.state !== 'AVAILABLE' || row.item.missionId?.S !== missionId ||
          row.item.missionState?.S !== phase)) {
        return { status: 409, message: 'A package has been claimed or collected. It must not be silently unassigned.' }
      }
      const cancelledAt = new Date().toISOString()
      const prevDest = phase === 'APPROVED' ? missionItem.destination?.S?.trim() || null : null
      const writes = [
        {
          Update: {
            TableName: missionsTable,
            Key: { missionId: { S: missionId } },
            UpdateExpression: 'SET #state = :cancelled, #cancelledAt = :now, #cancelledBy = :by',
            ConditionExpression: link
              ? '#state = :phase AND requestId = :request AND siteId = :site AND missionCoverageQuantity = :coverage'
              : '#state = :phase',
            ExpressionAttributeNames: {
              '#state': 'state', '#cancelledAt': 'cancelledAt', '#cancelledBy': 'cancelledBy',
            },
            ExpressionAttributeValues: {
              ':cancelled': { S: 'CANCELLED' }, ':now': { S: cancelledAt },
              ':by': { S: subject }, ':phase': { S: phase },
              ...(link && {
                ':request': missionItem.requestId, ':site': missionItem.siteId, ':coverage': missionItem.missionCoverageQuantity,
              }),
            },
          },
        },
        ...rows.map(row => ({
          Update: {
            TableName: table, Key: { bundleId: { S: row.task.bundleId } },
            UpdateExpression: prevDest
              ? 'SET #prevDest = :prevDest, #prevDestAt = :now REMOVE #mission, #phase, #assignment, #recovery, #recoveryAt'
              : 'REMOVE #mission, #phase, #assignment, #recovery, #recoveryAt',
            ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND #mission = :mission AND #phase = :phase',
            ExpressionAttributeNames: {
              '#state': 'state', '#owner': 'owner', '#mission': 'missionId',
              '#phase': 'missionState', '#assignment': 'assignmentId', '#recovery': 'recoveryReason', '#recoveryAt': 'recoveryAt',
              ...(prevDest && { '#prevDest': 'previousDestination', '#prevDestAt': 'previousDestinationAt' }),
            },
            ExpressionAttributeValues: {
              ':available': { S: 'AVAILABLE' }, ':mission': { S: missionId },
              ':phase': { S: phase },
              ...(prevDest && { ':prevDest': { S: prevDest }, ':now': { S: cancelledAt } }),
            },
          },
        })),
      ]
      if (link) writes.push(field.activity(link.siteId, subject, 'Cancelled mission · freed ' + link.missionCoverageQuantity + ' blankets', { missionId }))
      return { link, writes }
    }

    const field = fieldStore(db, reliefTable, requests, cancellation, missionConflict, () => siteCitiesMap)
    // Keep original task definitions for historical cancelled mission links.
    const active = tasks.filter(task => !Object.hasOwn(retired, task.bundleId))
    return { tasks: active, points, siteCitiesMap, sites, requests, field, readBundle, missionTaskList, missionLink, missionView, loadMission, inventoryView, optionsView, cancellation }
  }

  return async event => {
    // Only the JWT-authorized API Gateway integration may invoke this function.
    const claims = event.requestContext?.authorizer?.jwt?.claims
    if (!clientId || claims?.client_id !== clientId || claims.token_use !== 'access' ||
        typeof claims.sub !== 'string' || !claims.sub.trim()) {
      return reply(401, { message: 'Volunteer sign-in required.' })
    }
    const subject = claims.sub
    let configured, current
    try {
      if (reliefTable) {
        current = await readIntake(db, reliefTable)
        configured = mergedCatalog(await loadConfiguredPlaces(db, reliefTable), current)
      }
    } catch {
      return reply(503, { message: 'Location catalog unavailable. Refresh before continuing.' })
    }
    const catalog = resolvePlaces(configured, Boolean(reliefTable))
    const hasConfiguredPlaces = catalog.extraSites.length > 0 || catalog.extraPoints.length > 0
    const placesPayload = hasConfiguredPlaces
      ? { places: { sites: catalog.extraSites, points: catalog.extraPoints } }
      : {}
    const {
      tasks, points, siteCitiesMap, sites, requests, field,
      readBundle, missionTaskList, missionLink, missionView, loadMission, inventoryView, optionsView, cancellation,
    } = scopedServices(catalog, current?.retired ?? {})

    async function planningPlaces() {
      const archivedSiteIds = reliefTable ? await field.archivedIds() : []
      return archivedSiteIds.length
        ? { places: { sites: catalog.extraSites, points: catalog.extraPoints, archivedSiteIds } }
        : placesPayload
    }

    // Coordinator role comes from the signed cognito:groups claim. Frontend
    // changes cannot forge it, and a volunteer token never carries it.
    const groups = parseGroups(claims['cognito:groups'])
    const coordinator = Boolean(coordinatorGroup && groups.includes(coordinatorGroup))
    const access = coordinator ? { authorized: true, city: null, reason: null } : resolveVolunteerAccess(claims, groups)
    const volunteerCity = access.city
    const claimDisplayName = safeDisplayClaim(claims)
    function requireCoordinator(target = missionsTable) {
      if (!target || !coordinatorGroup) {
        return reply(503, { message: 'Coordinator service is not configured.' })
      }
      if (!coordinator) return reply(403, { message: 'Coordinator access required.' })
      return null
    }

    async function custody(task, update, action, collection) {
      if (!reliefTable || !missionsTable) return db.updateItem(update)
      const row = await read(task)
      const missionId = row?.missionId?.S
      if (collection && missionId !== collection.missionId) throw Object.assign(new Error('Stale mission'), { name: 'ConditionalCheckFailedException' })
      if (!missionId) return db.updateItem(update)
      const mission = await readMission(missionId)
      if (!mission) throw new Error('Pickup mission missing')
      const link = missionLink(mission)
      if (collection && (mission.state?.S !== 'APPROVED' || !missionTaskList(mission).includes(task))) {
        throw Object.assign(new Error('Mission changed'), { name: 'ConditionalCheckFailedException' })
      }
      if (!link && !collection) return db.updateItem(update)
      update.ConditionExpression += ' AND #mission = :loggedMission'
      update.ExpressionAttributeValues[':loggedMission'] = { S: missionId }
      await db.transactWriteItems({ TransactItems: [
        ...(collection ? [{ ConditionCheck: missionGuard(missionsTable, mission, link) }] : []),
        { Update: update },
        field.activity(link?.siteId ?? 'LEGACY#' + missionId, subject, action + ' · ' + task.blankets + ' blankets', {
          missionId, bundleId: task.bundleId, role: 'Volunteer',
        }),
      ] })
    }

    const requestRoute = event.routeKey === 'GET /requests' || event.routeKey === 'POST /requests'
    try {
      if (['POST /places', 'POST /stock', 'POST /repack'].includes(event.routeKey)) {
        const denied = requireCoordinator(reliefTable)
        if (denied) return denied
        const { value, error } = jsonBody(event)
        if (error) return reply(400, { message: error })
        const result = await intake({ db, reliefTable, table, current, catalog, subject, body: value,
          stock: event.routeKey !== 'POST /places', repack: event.routeKey === 'POST /repack' })
        return reply(result.status ?? 200, result)
      }
      if (event.routeKey === 'GET /field' || event.routeKey === 'POST /field') {
        if (!reliefTable) return reply(503, { message: 'Field storage unavailable.' })
        if (event.routeKey === 'GET /field') {
          const denied = requireCoordinator(reliefTable)
          if (denied) return denied
          const site = event.queryStringParameters?.siteId
          if (site !== undefined && !validSite(site, siteCitiesMap)) return reply(400, { message: 'Unknown site.' })
          return reply(200, { ...(await field.list(site)), ...placesPayload })
        }
        const { value, error } = jsonBody(event)
        if (error) return reply(400, { message: error })
        if (!coordinator) {
          if (!access.authorized) return reply(403, { message: access.reason })
          if (value.action === 'observe' && siteCitiesMap[value.siteId] !== volunteerCity) {
            return reply(403, { message: 'This site is outside your assigned city (' + volunteerCity + ').' })
          }
          if (value.action === 'propose' && value.location?.cityId !== volunteerCity) {
            return reply(403, { message: 'You can only propose locations in your assigned city (' + volunteerCity + ').' })
          }
        }
        const result = await field.save(value, subject, coordinator, (body, siteWrites) =>
          intake({ db, reliefTable, table, current, catalog, subject, body, siteWrites }))
        return reply(result.status, result)
      }
      if (requestRoute) {
        const denied = requireCoordinator(reliefTable)
        if (denied) return denied
        if (event.routeKey === 'GET /requests') {
          const siteId = event.queryStringParameters?.siteId
          if (siteId !== undefined && !validSite(siteId, siteCitiesMap)) return reply(400, { message: 'Unknown relief site.' })
          return reply(200, { requests: await requests.list(siteId), ...placesPayload })
        }
        const { value, error } = jsonBody(event)
        const problem = error || validateRequest(value, siteCitiesMap)
        if (problem) return reply(400, { message: problem })
        try {
          return reply(201, { request: await requests.create(value, subject), replay: false })
        } catch (error) {
          if (!conditionalConflict(error)) throw error
          const result = await requests.resolveConflict(value, subject)
          return result.request ? reply(200, { ...result, replay: true }) : reply(409, result)
        }
      }

      if (event.routeKey === 'GET /pickups') {
        const destinations = new Map()
        const contexts = new Map()
        async function contextFor(link) {
          const [[request], latest] = await Promise.all([requests.list(link.siteId), field.latest(link.siteId)])
          if (request?.requestId !== link.requestId) throw Error('Request changed')
          return { siteId: link.siteId, deliverBy: request.deliverBy ?? null, latest }
        }
        const pickups = (await Promise.all(tasks.map(async task => {
          const item = await read(task)
          if (task.cityId && !item) return null
          const state = checkItem(task, item)
          const mine = item.owner?.S === subject
          const legacyOpenWithoutRelief = !reliefTable && !task.cityId && access.reason === 'No assigned city on your volunteer account. Contact a coordinator.'
          if (!coordinator && !mine) {
            if (!access.authorized && !legacyOpenWithoutRelief) return null
            if (access.authorized && task.cityId && task.cityId !== volunteerCity) return null
          }
          let context = {}
          let destination = null
          let missionLabel, code
          if (missionsTable && item.missionState?.S === 'APPROVED' && (state === 'AVAILABLE' || mine)) {
            const id = item.missionId.S
            if (!destinations.has(id)) destinations.set(id, readMission(id))
            const mission = await destinations.get(id)
            if (mission?.state?.S !== 'APPROVED' || !missionTaskList(mission).includes(task) ||
                !mission.destination?.S?.trim()) throw new Error('Inconsistent pickup destination')
            const link = missionLink(mission)
            if (link && reliefTable) {
              if (!contexts.has(id)) contexts.set(id, contextFor(link))
              context = await contexts.get(id)
            }
            destination = mission.destination.S
            code = labelCode(mission, task)
            missionLabel = mission.createdAt?.S ? mission.createdAt.S.slice(0, 16).replace('T', ' ') + ' UTC' : '· legacy'
          }
          return {
            ...task,
            ...context, state, destination, mine, ...(missionLabel && { missionLabel, missionId: item.missionId.S, labelCode: code }),
            ...(mine && { ...evidenceView(item, true), issue: item.issue?.S, pickedUpAt: item.pickedUpAt?.S, arrivedAt: item.arrivedAt?.S, deliveredAt: item.deliveredAt?.S }),
            ...(item.previousDestination?.S && (state === 'AVAILABLE' || mine)
              ? { previousDestination: item.previousDestination.S, previousDestinationAt: item.previousDestinationAt?.S ?? null }
              : {}),
            ...(state === 'AVAILABLE' && item.missionState?.S === 'APPROVED' || mine && item.missionId
              ? { assignmentId: assignmentOf(item) } : {}),
            ...(mine && item.claimId ? { claimId: item.claimId.S } : {}),
            recoveryReason: (state === 'AVAILABLE' && item.missionState?.S === 'APPROVED') || mine
              ? item.recoveryReason?.S ?? null : null,
            missionState: item.missionState?.S ?? null,
          }
        }))).filter(Boolean)
        const collectionPoints = points.filter(p => (coordinator || !p.cityId || (access.authorized && p.cityId === volunteerCity) || pickups.some(t => t.mine && t.pointId === p.id)) &&
          (!p.cityId || pickups.some(t => t.pointId === p.id))).map(point => ({
          ...point,
          available: pickups.filter(p => p.pointId === point.id && p.state === 'AVAILABLE' &&
            p.missionState === 'APPROVED').reduce((sum, p) => sum + p.blankets, 0),
        }))
        return reply(200, { collectionPoints, pickups, ...await planningPlaces(),
          ...(volunteerCity && { volunteerCity }),
          ...(current?.retired && { retiredBundleIds: Object.keys(current.retired) }) })
      }

      if (event.routeKey === 'POST /pickups/{taskId}/claim') {
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown pickup task.' })
        const legacyOpenWithoutRelief = !reliefTable && !task.cityId && access.reason === 'No assigned city on your volunteer account. Contact a coordinator.'
        if (!coordinator && !legacyOpenWithoutRelief) {
          if (!access.authorized) return reply(403, { message: access.reason })
          if (task.cityId && task.cityId !== volunteerCity) {
            return reply(403, { message: 'This pickup is outside your assigned city (' + volunteerCity + ').' })
          }
        }

        const parsed = pickupBody(event, 'claim')
        if (parsed.error) return reply(400, { message: parsed.error })
        const { assignmentId } = parsed.value
        const claimed = (claimId, replay) => reply(200, {
          ...task, state: 'CLAIMED', mine: true, assignmentId, claimId, replay,
        })
        const claimId = randomUUID()
        try {
          await custody(task, {
            ...key(task),
            UpdateExpression: 'SET #state = :claimed, #owner = :volunteer, #assignment = :assignment, #claim = :claim, claimedAt = :claimedAt' +
              (claimDisplayName ? ', ownerName = :ownerName' : ''),
            ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND taskId = :task AND pointId = :point AND blankets = :count AND #phase = :approved AND attribute_type(#mission, :string) AND size(#mission) > :zero AND attribute_not_exists(#claim) AND (#assignment = :assignment OR (attribute_not_exists(#assignment) AND #mission = :assignment))',
            ExpressionAttributeNames: {
              '#state': 'state', '#owner': 'owner', '#phase': 'missionState', '#mission': 'missionId',
              '#assignment': 'assignmentId', '#claim': 'claimId',
            },
            ExpressionAttributeValues: {
              ':assignment': { S: assignmentId }, ':claim': { S: claimId },
              ':claimedAt': { S: new Date().toISOString() },
              ...(claimDisplayName && { ':ownerName': { S: claimDisplayName } }),
              ':available': { S: 'AVAILABLE' }, ':claimed': { S: 'CLAIMED' },
              ':volunteer': { S: subject }, ':task': { S: task.taskId },
              ':point': { S: task.pointId }, ':count': { N: String(task.blankets) },
              ':approved': { S: 'APPROVED' }, ':string': { S: 'S' }, ':zero': { N: '0' },
            },
          }, 'Claimed')
          return claimed(claimId, false)
        } catch (error) {
          if (!conditionalConflict(error)) throw error
          const item = await read(task)
          const state = checkItem(task, item)
          if (item.missionState?.S === 'DRAFT') {
            return reply(409, { message: 'This bundle is reserved for a mission awaiting coordinator approval.' })
          }
          if (state === 'PICKED_UP') return reply(409, { message: 'This bundle was already picked up.' })
          if (state === 'AVAILABLE' && !item.missionId) {
            return reply(409, { message: 'This inventory is not assigned to an approved mission.' })
          }
          if (item.missionState?.S !== 'APPROVED' || assignmentOf(item) !== assignmentId ||
              state !== 'CLAIMED' || !item.claimId) {
            return reply(409, { message: 'This pickup changed. Refresh and review the current assignment.' })
          }
          if (item.owner.S === subject) return claimed(item.claimId.S, true)
          return reply(409, { message: 'Another volunteer already claimed this bundle.' })
        }
      }

      // A volunteer can relinquish only their own not-yet-collected pickup. The
      // mission remains approved, so a replacement volunteer can claim it.
      if (event.routeKey === 'POST /pickups/{taskId}/release') {
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown pickup task.' })
        const parsed = pickupBody(event, 'release')
        if (parsed.error) return reply(400, { message: parsed.error })
        const { assignmentId, claimId, reason } = parsed.value
        if (!['UNAVAILABLE', 'DELAYED', 'OTHER'].includes(reason)) {
          return reply(400, { message: 'Select a reason for releasing this pickup.' })
        }
        try {
          await custody(task, {
            ...key(task),
            UpdateExpression: 'SET #state = :available, #recovery = :reason, #recoveryAt = :now, #assignment = :next REMOVE #owner, ownerName, #claim, claimedAt',
            ConditionExpression: '#state = :claimed AND #owner = :subject AND #assignment = :assignment AND #claim = :claim AND #phase = :approved AND attribute_type(#mission, :string) AND size(#mission) > :zero AND taskId = :task AND pointId = :point AND blankets = :count',
            ExpressionAttributeNames: {
              '#state': 'state', '#owner': 'owner', '#phase': 'missionState',
              '#assignment': 'assignmentId', '#claim': 'claimId',
              '#mission': 'missionId', '#recovery': 'recoveryReason', '#recoveryAt': 'recoveryAt',
            },
            ExpressionAttributeValues: {
              ':claimed': { S: 'CLAIMED' }, ':available': { S: 'AVAILABLE' },
              ':subject': { S: subject }, ':approved': { S: 'APPROVED' },
              ':assignment': { S: assignmentId }, ':claim': { S: claimId },
              ':string': { S: 'S' }, ':zero': { N: '0' },
              ':task': { S: task.taskId }, ':point': { S: task.pointId }, ':count': { N: String(task.blankets) },
              ':next': { S: randomUUID() }, ':reason': { S: reason }, ':now': { S: new Date().toISOString() },
            },
          }, 'Released · ' + reason)
          return reply(200, { ...task, state: 'AVAILABLE', released: true })
        } catch (error) {
          if (!conditionalConflict(error)) throw error
          const item = await read(task)
          checkItem(task, item)
          return reply(409, { message: 'Pickup has changed or is not yours to release. Refresh before retrying.' })
        }
      }

      if (event.routeKey === 'POST /pickups/{taskId}/problem') {
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown bag.' })
        const parsed = pickupBody(event, 'problem')
        if (parsed.error) return reply(400, { message: parsed.error })
        const { assignmentId, claimId, reason } = parsed.value
        if (!['Delayed', 'Destination inaccessible', 'Package damaged'].includes(reason)) {
          return reply(400, { message: 'Choose a problem.' })
        }
        try {
          await custody(task, {
            ...key(task),
            ConditionExpression: '#state = :picked AND #owner = :actor AND assignmentId = :assignment AND claimId = :claim AND missionState = :approved AND #mission <> :empty AND (attribute_not_exists(#issue) OR #issue <> :reason)',
            UpdateExpression: 'SET #issue = :reason, issueAt = :now',
            ExpressionAttributeNames: { '#state': 'state', '#owner': 'owner', '#mission': 'missionId', '#issue': 'issue' },
            ExpressionAttributeValues: {
              ':picked': { S: 'PICKED_UP' }, ':actor': { S: subject }, ':assignment': { S: assignmentId },
              ':claim': { S: claimId }, ':approved': { S: 'APPROVED' }, ':empty': { S: '' },
              ':reason': { S: reason }, ':now': { S: new Date().toISOString() },
            },
          }, 'Problem reported · ' + reason)
          return reply(200, { state: 'PICKED_UP', issue: reason })
        } catch (error) {
          if (!missionConflict(error)) throw error
          return reply(409, { message: 'Already reported or custody changed. Refresh your tasks.' })
        }
      }

      // Collection is NOT delivery to a beneficiary. The authenticated owner
      // alone may confirm physical collection; once collected it cannot be
      // released or reassigned through the volunteer interface.
      if (event.routeKey === 'POST /pickups/{taskId}/complete') {
        const parsed = pickupBody(event, 'complete')
        if (parsed.error) return reply(400, { message: parsed.error })
        const { assignmentId, claimId, bundleId, collectionMethod, missionId } = parsed.value
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown pickup task.' })
        // Old unlocated pilot records predate the physical collection protocol.
        // Regional bags cannot opt out by omitting the scan fields.
        const physical = task.cityId || bundleId !== undefined || missionId !== undefined || collectionMethod !== undefined
        if (physical && (!missionsTable || !reliefTable || !validId(missionId) ||
            !['QR_SCANNED', 'MANUAL_ID'].includes(collectionMethod) || bundleId !== task.bundleId)) {
          return reply(400, { message: 'Scan the matching bag or enter its full package identifier.' })
        }
        try {
          await custody(task, {
            ...key(task),
            UpdateExpression: 'SET #state = :picked, #pickedAt = :now' + (physical ? ', collectionMethod = :method' : ''),
            ConditionExpression: '#state = :claimed AND #owner = :subject AND #assignment = :assignment AND #claim = :claim AND #phase = :approved AND attribute_type(#mission, :string) AND size(#mission) > :zero AND taskId = :task AND pointId = :point AND blankets = :count',
            ExpressionAttributeNames: {
              '#state': 'state', '#owner': 'owner', '#phase': 'missionState',
              '#assignment': 'assignmentId', '#claim': 'claimId',
              '#mission': 'missionId', '#pickedAt': 'pickedUpAt',
            },
            ExpressionAttributeValues: {
              ...(physical && { ':method': { S: collectionMethod } }),
              ':claimed': { S: 'CLAIMED' }, ':picked': { S: 'PICKED_UP' },
              ':subject': { S: subject }, ':approved': { S: 'APPROVED' },
              ':assignment': { S: assignmentId }, ':claim': { S: claimId },
              ':string': { S: 'S' }, ':zero': { N: '0' },
              ':task': { S: task.taskId }, ':point': { S: task.pointId }, ':count': { N: String(task.blankets) },
              ':now': { S: new Date().toISOString() },
            },
          }, !physical ? 'Collected at hub' : collectionMethod === 'QR_SCANNED'
            ? 'Bag QR scanned and collection reported' : 'Package ID entered and collection reported',
          physical ? parsed.value : null)
          return reply(200, { ...task, state: 'PICKED_UP', mine: true, replay: false })
        } catch (error) {
          if (!conditionalConflict(error)) throw error
          const item = await read(task)
          const state = checkItem(task, item)
          if (state === 'PICKED_UP' && item.owner?.S === subject &&
              (!physical || (item.missionId?.S === missionId && item.collectionMethod?.S === collectionMethod)) &&
              item.assignmentId?.S === assignmentId && item.claimId?.S === claimId &&
              item.missionState?.S === 'APPROVED' && item.missionId?.S) {
            return reply(200, { ...task, state: 'PICKED_UP', mine: true, replay: true })
          }
          return reply(409, { message: 'Pickup cannot be confirmed. It may belong to another volunteer or already be released.' })
        }
      }

      if (['POST /pickups/{taskId}/arrive', 'POST /pickups/{taskId}/deliver'].includes(event.routeKey)) {
        const delivery = event.routeKey.endsWith('/deliver')
        if (!missionsTable || !reliefTable) return reply(503, { message: 'Destination reporting unavailable.' })
        const parsed = pickupBody(event, delivery ? 'deliver' : 'arrive')
        if (parsed.error) return reply(400, { message: parsed.error })
        const { assignmentId, claimId, labelCode: code, missionId } = parsed.value
        if (typeof code !== 'string' || !/^[A-F0-9]{8}$/.test(code)) return reply(400, { message: 'Refresh the active mission before continuing.' })
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown pickup task.' })
        const { item, state } = await readBundle(task)
        if ((missionId !== undefined && missionId !== item.missionId?.S) ||
            (parsed.value.method && !missionId) ||
            (delivery && (task.cityId || item.collectionMethod || missionId) && !item.arrivedAt) ||
            state !== 'PICKED_UP' || item.owner?.S !== subject || item.assignmentId?.S !== assignmentId ||
            item.claimId?.S !== claimId || item.missionState?.S !== 'APPROVED' ||
            !Number.isFinite(Date.parse(item.pickedUpAt?.S)) || (!delivery && item.arrivedAt)) {
          return reply(409, { message: 'Only the current owner of a collected bag can report a new arrival or handoff.' })
        }
        const mission = await readMission(item.missionId.S)
        if (mission?.state?.S !== 'APPROVED' || !mission.destination?.S?.trim() ||
            !missionTaskList(mission).includes(task) || labelCode(mission, task) !== code) {
          return reply(409, { message: 'Bag or destination changed. Check the latest mission label.' })
        }
        const link = missionLink(mission)
        // Legacy code-only arrival requests can record manual evidence only.
        const arrival = delivery ? null : checkArrival(
          { method: 'MANUAL_REPORTED', ...parsed.value },
          sites.find(s => s.id === link?.siteId), Date.parse(item.pickedUpAt.S), Date.now(), arrivalRadius)
        if (arrival?.error) return reply(422, { ...arrival, message: arrival.error })
        const writes = destinationWrites({ table, missionsTable, task, mission, link, item, subject, field, delivery, arrival })
        if (link && delivery) {
          const change = await requests.deliveryChange(link, task.blankets)
          if (change.status) return reply(change.status, change)
          writes.push(change.write)
        }
        try {
          await db.transactWriteItems({ TransactItems: writes })
        } catch (error) {
          if (!missionConflict(error)) throw error
          return reply(409, { message: 'Assignment, custody or request changed. Refresh and review History.' })
        }
        return reply(200, { taskId: task.taskId, state: delivery ? 'DELIVERED' : 'PICKED_UP',
          ...(arrival && { arrival }),
          destination: mission.destination.S, blankets: task.blankets, reportedAt: writes[1].Update.ExpressionAttributeValues[':now'].S })
      }

      if (event.routeKey === 'GET /missions') {
        const denied = requireCoordinator()
        if (denied) return denied
        // Regional packages are optional until the reviewed manifest is provisioned.
        const rows = (await Promise.all(tasks.map(async task => {
          const item = await read(task)
          return task.cityId && !item ? null : { task, item, state: checkItem(task, item) }
        }))).filter(Boolean)
        const missionItems = await scanMissions()
        const missions = missionItems.map(item => missionView(item, rows))
          .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
            a.missionId.localeCompare(b.missionId))
        return reply(200, { inventory: inventoryView(rows), options: optionsView(rows), missions, ...(current?.retired && { retired: current.retired }), ...await planningPlaces() })
      }

      if (event.routeKey === 'POST /missions') {
        const denied = requireCoordinator()
        if (denied) return denied
        const parsed = jsonBody(event)
        if (parsed.error) return reply(400, { message: parsed.error })
        const { destination, requirement, taskIds, requestId, siteId, expectedRequestVersion } = parsed.value
        const linked = ['requestId', 'siteId', 'expectedRequestVersion', 'missionCoverageQuantity']
          .some(field => Object.hasOwn(parsed.value, field))
        if (linked && (!validId(requestId) || !validSite(siteId, siteCitiesMap) ||
            !Number.isSafeInteger(expectedRequestVersion) || expectedRequestVersion < 1 ||
            Object.keys(parsed.value).some(field => !['requestId', 'siteId', 'expectedRequestVersion', 'taskIds', 'requirement'].includes(field)))) {
          return reply(400, { message: 'Supply requestId, siteId, expectedRequestVersion, taskIds and optionally requirement. The server determines destination and coverage.' })
        }
        if (!linked && (typeof destination !== 'string' || !destination.trim() || destination.trim().length > 120)) {
          return reply(400, { message: 'Destination must be a short place name.' })
        }
        if ((!linked || requirement !== undefined) && (!Number.isSafeInteger(requirement) || requirement < 1)) {
          return reply(400, { message: 'Blanket requirement must be a positive whole number.' })
        }
        if (!Array.isArray(taskIds) || taskIds.length < 1) {
          return reply(400, { message: 'Select at least one pickup task.' })
        }
        const selected = []
        for (const taskId of taskIds) {
          if (typeof taskId !== 'string' || selected.some(t => t.taskId === taskId)) {
            return reply(400, { message: 'Each pickup task must be a distinct task ID.' })
          }
          const task = tasks.find(t => t.taskId === taskId)
          if (!task) return reply(400, { message: 'Unknown pickup task.' })
          if (task.cityId && (!linked || task.cityId !== siteCitiesMap[siteId])) {
            return reply(400, { message: 'Choose packages from the destination city and link the site request.' })
          }
          selected.push(task)
        }

        // Catalog counts are checked against every physical bundle at commit.
        const committed = selected.reduce((sum, task) => sum + task.blankets, 0)
        const coverage = linked
          ? await requests.coverageChange({ requestId, siteId, expectedRequestVersion }, committed)
          : null
        if (coverage?.status) return reply(coverage.status, coverage)
        const rows = await Promise.all(selected.map(readBundle))
        for (const row of rows) {
          if (row.state !== 'AVAILABLE') {
            return reply(409, { message: row.task.bundleId + ' is no longer available.' })
          }
          if (row.item.missionState?.S) {
            return reply(409, { message: row.task.bundleId + ' is already committed to another mission.' })
          }
        }
        if (requirement !== undefined && committed < requirement) {
          return reply(400, {
            message: 'Selected pickups cover ' + committed + ' blankets, below the requirement of ' + requirement + '.',
          })
        }

        const missionId = 'mission-' + randomUUID()
        const now = new Date().toISOString()
        const missionItem = {
          missionId: { S: missionId },
          destination: { S: linked ? siteDestination(coverage.request.siteId, sites) : destination.trim() },
          requirement: { N: String(requirement ?? committed) },
          ...(linked && {
            requestId: { S: coverage.request.requestId },
            siteId: { S: coverage.request.siteId },
            missionCoverageQuantity: { N: String(committed) },
          }),
          state: { S: 'DRAFT' },
          createdBy: { S: subject },
          createdAt: { S: now },
          tasks: { L: rows.map(row => ({
            M: {
              taskId: { S: row.task.taskId },
              bundleId: { S: row.task.bundleId },
              pointId: { S: row.task.pointId },
              blankets: { N: String(row.task.blankets) },
            },
          })) },
        }

        // One transaction: the mission appears only if every selected bundle
        // is still free, so two missions can never commit the same bundle.
        try {
          await db.transactWriteItems({
            TransactItems: [
              {
                Put: {
                  TableName: missionsTable,
                  Item: missionItem,
                  ConditionExpression: 'attribute_not_exists(#mission)',
                  ExpressionAttributeNames: { '#mission': 'missionId' },
                },
              },
              ...(coverage ? [coverage.write, field.activity(siteId, subject, 'Draft reserved ' + committed + ' blankets', { missionId })] : []),
              ...rows.map(row => ({
                Update: {
                  TableName: table,
                  Key: { bundleId: { S: row.task.bundleId } },
                  UpdateExpression: 'SET #mission = :mission, #phase = :draft, #assignment = :assignment',
                  ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND attribute_not_exists(#mission) AND taskId = :task AND pointId = :point AND blankets = :count',
                  ExpressionAttributeNames: {
                    '#state': 'state', '#owner': 'owner', '#mission': 'missionId', '#phase': 'missionState', '#assignment': 'assignmentId',
                  },
                  ExpressionAttributeValues: {
                    ':assignment': { S: randomUUID() },
                    ':available': { S: 'AVAILABLE' }, ':mission': { S: missionId }, ':draft': { S: 'DRAFT' },
                    ':task': { S: row.task.taskId }, ':point': { S: row.task.pointId },
                    ':count': { N: String(row.task.blankets) },
                  },
                },
              })),
            ],
          })
        } catch (error) {
          if (missionConflict(error)) {
            if (linked) return reply(409, { message: 'Request or inventory changed. Refresh the request version and available packages before retrying.' })
            return reply(409, { message: 'Inventory changed while creating this mission. Review and retry.' })
          }
          throw error
        }
        return reply(201, missionView(missionItem, rows))
      }

      // Cancel a draft or an approved mission only while NONE of its bundles
      // has been claimed or collected. A single transaction releases every
      // commitment. Claimed/picked-up physical stock remains protected.
      if (event.routeKey === 'POST /missions/{missionId}/cancel') {
        const denied = requireCoordinator()
        if (denied) return denied
        if (event.body) return reply(400, { message: 'Send an empty cancellation request.' })
        const missionId = event.pathParameters?.missionId
        if (typeof missionId !== 'string' || !missionId) return reply(404, { message: 'Unknown mission.' })
        const result = await cancellation(missionId, subject)
        if (result.status) return reply(result.status, result)
        const { link, writes } = result
        const coverage = link ? await requests.coverageChange(link, -link.missionCoverageQuantity) : null
        if (coverage?.status) return reply(coverage.status, coverage)
        try {
          await db.transactWriteItems({ TransactItems: coverage ? [...writes, coverage.write] : writes })
          return reply(200, { cancelled: true, replay: false, missionId, ...link })
        } catch (error) {
          if (!missionConflict(error)) throw error
          return reply(409, { message: 'Mission commitments changed. Refresh before retrying cancellation.' })
        }
      }

      if (event.routeKey === 'POST /missions/{missionId}/approve') {
        const denied = requireCoordinator()
        if (denied) return denied
        const missionId = event.pathParameters?.missionId
        if (typeof missionId !== 'string' || !missionId) return reply(404, { message: 'Unknown mission.' })
        if (event.body) return reply(400, { message: 'Send an empty approval. Identity comes from sign-in.' })
        const missionItem = await readMission(missionId)
        if (!missionItem) return reply(404, { message: 'Unknown mission.' })
        const state = missionItem.state?.S
        if (!MISSION_STATES.includes(state)) throw new Error('Inconsistent mission record')
        if (state === 'CANCELLED') return reply(409, { message: 'This mission was cancelled and cannot be approved.' })
        const link = missionLink(missionItem)

        // Approval is idempotent and never a state transition backwards: an
        // approved mission stays approved and cannot be revoked here.
        if (state === 'APPROVED') return reply(200, { ...(await loadMission(missionItem)), replay: true })
        let fieldGuardCheck = null
        if (link && reliefTable) {
          const guard = await field.approvalGuard(link.siteId)
          if (guard.blocked) {
            return reply(409, { message: 'Latest field report for this relief site is unverified. Verify or reject it in Field reports before approving this mission.' })
          }
          fieldGuardCheck = guard.check
        }

        const rows = await Promise.all(missionTaskList(missionItem).map(readBundle))
        for (const row of rows) {
          if (row.state !== 'AVAILABLE' || row.item.missionId?.S !== missionId ||
              row.item.missionState?.S !== 'DRAFT') {
            return reply(409, { message: row.task.bundleId + ' no longer matches this mission. Review before approving.' })
          }
        }
        const committed = rows.reduce((sum, row) => sum + row.task.blankets, 0)
        const requirement = Number(missionItem.requirement?.N)
        if (!Number.isSafeInteger(requirement) || requirement < 1 || committed < requirement) {
          return reply(409, { message: 'Mission no longer covers its blanket requirement. Review before approving.' })
        }

        const approvedAt = new Date().toISOString()
        try {
          await db.transactWriteItems({
            TransactItems: [
              ...(fieldGuardCheck ? [fieldGuardCheck] : []),
              ...(link ? [field.activity(link.siteId, subject, 'Approved mission · ' + link.missionCoverageQuantity + ' blankets', { missionId })] : []),
              {
                Update: {
                  TableName: missionsTable,
                  Key: { missionId: { S: missionId } },
                  UpdateExpression: 'SET #state = :approved, #approvedBy = :subject, #approvedAt = :now',
                  ConditionExpression: '#state = :draft',
                  ExpressionAttributeNames: {
                    '#state': 'state', '#approvedBy': 'approvedBy', '#approvedAt': 'approvedAt',
                  },
                  ExpressionAttributeValues: {
                    ':approved': { S: 'APPROVED' }, ':draft': { S: 'DRAFT' },
                    ':subject': { S: subject }, ':now': { S: approvedAt },
                  },
                },
              },
              ...rows.map(row => ({
                Update: {
                  TableName: table,
                  Key: { bundleId: { S: row.task.bundleId } },
                  UpdateExpression: 'SET #phase = :approved',
                  ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND #mission = :mission AND #phase = :draft AND taskId = :task AND pointId = :point AND blankets = :count',
                  ExpressionAttributeNames: {
                    '#state': 'state', '#owner': 'owner', '#mission': 'missionId', '#phase': 'missionState',
                  },
                  ExpressionAttributeValues: {
                    ':available': { S: 'AVAILABLE' }, ':approved': { S: 'APPROVED' }, ':draft': { S: 'DRAFT' },
                    ':mission': { S: missionId }, ':task': { S: row.task.taskId },
                    ':point': { S: row.task.pointId }, ':count': { N: String(row.task.blankets) },
                  },
                },
              })),
            ],
          })
        } catch (error) {
          if (missionConflict(error)) {
            return reply(409, { message: 'Mission or field evidence changed while approving. Refresh and review.' })
          }
          throw error
        }
        // The transaction confirmed every bundle flipped to APPROVED together
        // with the mission, so the response reflects the committed state.
        return reply(200, missionView(
          { ...missionItem, state: { S: 'APPROVED' }, approvedBy: { S: subject }, approvedAt: { S: approvedAt } },
          rows,
        ))
      }

      return reply(404, { message: 'Unknown route.' })
    } catch {
      if (event.routeKey.endsWith(' /field')) return reply(503, { message: 'Field state uncertain. Refresh and check history before retrying.' })
      if (requestRoute) return reply(503, { message: 'Relief request state could not be confirmed. Retry with the same clientRequestId.' })
      return reply(503, { message: 'Inventory could not be confirmed. Refresh before retrying.' })
    }
  }
}
