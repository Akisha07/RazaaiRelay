import { randomUUID } from 'node:crypto'
import { points, tasks } from './catalog.mjs'

const BUNDLE_STATES = ['AVAILABLE', 'CLAIMED', 'PICKED_UP']
const MISSION_STATES = ['DRAFT', 'APPROVED']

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

// The catalog is the authoritative physical inventory: one task per indivisible
// bundle. Extra mission attributes are only valid in the shapes the mission
// workflow writes together, so torn or foreign records fail closed.
function checkItem(task, item) {
  const state = item?.state?.S
  const phase = item?.missionState?.S
  const mission = item?.missionId?.S
  if (item?.taskId?.S !== task.taskId || item.bundleId?.S !== task.bundleId ||
      item.pointId?.S !== task.pointId || item.blankets?.N !== String(task.blankets) ||
      !BUNDLE_STATES.includes(state) ||
      (state === 'AVAILABLE' && item.owner) || (state === 'CLAIMED' && !item.owner?.S) ||
      ((item.missionId || item.missionState) && (!mission || !MISSION_STATES.includes(phase))) ||
      (phase === 'DRAFT' && state !== 'AVAILABLE')) {
    throw new Error('Missing or inconsistent inventory')
  }
  return state
}

export function createHandler(db, table, clientId, missionsTable = null, coordinatorGroup = null) {
  const key = task => ({ TableName: table, Key: { bundleId: { S: task.bundleId } } })
  const read = async task => (await db.getItem({ ...key(task), ConsistentRead: true })).Item
  const readMission = async missionId => (await db.getItem({
    TableName: missionsTable, Key: { missionId: { S: missionId } }, ConsistentRead: true,
  })).Item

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

  function missionView(missionItem, rows) {
    const state = missionItem?.state?.S
    const requirement = Number(missionItem?.requirement?.N)
    if (!MISSION_STATES.includes(state) || !Number.isSafeInteger(requirement) || requirement < 1) {
      throw new Error('Inconsistent mission record')
    }
    const byBundle = new Map(rows.map(row => [row.task.bundleId, row]))
    const view = missionTaskList(missionItem).map(task => {
      const row = byBundle.get(task.bundleId)
      if (!row) throw new Error('Inconsistent mission record')
      return {
        taskId: task.taskId, bundleId: task.bundleId, pointId: task.pointId,
        blankets: task.blankets, state: row.state, owner: row.item.owner?.S ?? null,
      }
    })
    return {
      missionId: missionItem.missionId?.S,
      destination: missionItem.destination?.S,
      requirement,
      state,
      createdBy: missionItem.createdBy?.S ?? null,
      createdAt: missionItem.createdAt?.S ?? null,
      approvedBy: missionItem.approvedBy?.S ?? null,
      approvedAt: missionItem.approvedAt?.S ?? null,
      tasks: view,
      progress: {
        total: view.length,
        available: state === 'APPROVED' ? view.filter(task => task.state === 'AVAILABLE').length : 0,
        claimed: view.filter(task => task.state === 'CLAIMED' || task.state === 'PICKED_UP').length,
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
    return points.map(point => {
      const atPoint = rows.filter(row => row.task.pointId === point.id)
      const phase = row => row.item.missionState?.S
      return {
        id: point.id,
        name: point.name,
        total: blankets(atPoint),
        available: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && !phase(row))),
        reserved: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && phase(row) === 'DRAFT')),
        approved: blankets(atPoint.filter(row => row.state === 'AVAILABLE' && phase(row) === 'APPROVED')),
        claimed: blankets(atPoint.filter(row => row.state === 'CLAIMED')),
        pickedUp: blankets(atPoint.filter(row => row.state === 'PICKED_UP')),
      }
    })
  }

  function optionsView(rows) {
    return rows.map(row => ({
      taskId: row.task.taskId,
      bundleId: row.task.bundleId,
      pointId: row.task.pointId,
      blankets: row.task.blankets,
      state: row.state,
      missionState: row.item.missionState?.S ?? null,
    }))
  }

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

  return async event => {
    // Only the JWT-authorized API Gateway integration may invoke this function.
    const claims = event.requestContext?.authorizer?.jwt?.claims
    if (!clientId || claims?.client_id !== clientId || claims.token_use !== 'access' ||
        typeof claims.sub !== 'string' || !claims.sub.trim()) {
      return reply(401, { message: 'Volunteer sign-in required.' })
    }
    const subject = claims.sub

    // Coordinator role comes from the signed cognito:groups claim. Frontend
    // changes cannot forge it, and a volunteer token never carries it.
    const rawGroups = claims['cognito:groups']
    const groups = Array.isArray(rawGroups) ? rawGroups
      : typeof rawGroups === 'string' ? rawGroups.split(',') : []
    const coordinator = Boolean(coordinatorGroup && groups.includes(coordinatorGroup))
    function requireCoordinator() {
      if (!missionsTable || !coordinatorGroup) {
        return reply(503, { message: 'Mission planning is not configured.' })
      }
      if (!coordinator) return reply(403, { message: 'Coordinator access required.' })
      return null
    }

    try {
      if (event.routeKey === 'GET /pickups') {
        const pickups = await Promise.all(tasks.map(async task => {
          const item = await read(task)
          return {
            ...task,
            state: checkItem(task, item),
            missionState: item.missionState?.S ?? null,
            mine: item.owner?.S === subject,
          }
        }))
        const collectionPoints = points.map(point => ({
          ...point,
          available: pickups.filter(p => p.pointId === point.id && p.state === 'AVAILABLE' &&
            p.missionState === 'APPROVED').reduce((sum, p) => sum + p.blankets, 0),
        }))
        return reply(200, { collectionPoints, pickups })
      }

      if (event.routeKey === 'POST /pickups/{taskId}/claim') {
        if (event.body) return reply(400, { message: 'Send an empty claim. Identity comes from sign-in.' })
        const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
        if (!task) return reply(404, { message: 'Unknown pickup task.' })

        // Approval writes the phase and mission assignment atomically with the
        // mission. Require both on the same item at the instant of claim.
        const claimed = replay => reply(200, { ...task, state: 'CLAIMED', mine: true, replay })
        try {
          await db.updateItem({
            ...key(task),
            UpdateExpression: 'SET #state = :claimed, #owner = :volunteer',
            ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND taskId = :task AND pointId = :point AND blankets = :count AND #phase = :approved AND attribute_type(#mission, :string) AND size(#mission) > :zero',
            ExpressionAttributeNames: { '#state': 'state', '#owner': 'owner', '#phase': 'missionState', '#mission': 'missionId' },
            ExpressionAttributeValues: {
              ':available': { S: 'AVAILABLE' }, ':claimed': { S: 'CLAIMED' },
              ':volunteer': { S: subject }, ':task': { S: task.taskId },
              ':point': { S: task.pointId }, ':count': { N: String(task.blankets) },
              ':approved': { S: 'APPROVED' }, ':string': { S: 'S' }, ':zero': { N: '0' },
            },
          })
          return claimed(false)
        } catch (error) {
          if (error.name !== 'ConditionalCheckFailedException') throw error
          const item = await read(task)
          const state = checkItem(task, item)
          if (item.missionState?.S === 'DRAFT') {
            return reply(409, { message: 'This bundle is reserved for a mission awaiting coordinator approval.' })
          }
          if (state === 'PICKED_UP') return reply(409, { message: 'This bundle was already picked up.' })
          if (state === 'AVAILABLE' && !item.missionId) {
            return reply(409, { message: 'This inventory is not assigned to an approved mission.' })
          }
          // Older pilot claims lack mission fields. Replay ownership without writing.
          if (state !== 'CLAIMED') throw error
          if (item.owner.S === subject) return claimed(true)
          return reply(409, { message: 'Another volunteer already claimed this bundle.' })
        }
      }

      if (event.routeKey === 'GET /missions') {
        const denied = requireCoordinator()
        if (denied) return denied
        const rows = await Promise.all(tasks.map(readBundle))
        const missionItems = await scanMissions()
        const missions = missionItems.map(item => missionView(item, rows))
          .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
            a.missionId.localeCompare(b.missionId))
        return reply(200, { inventory: inventoryView(rows), options: optionsView(rows), missions })
      }

      if (event.routeKey === 'POST /missions') {
        const denied = requireCoordinator()
        if (denied) return denied
        const parsed = jsonBody(event)
        if (parsed.error) return reply(400, { message: parsed.error })
        const { destination, requirement, taskIds } = parsed.value
        if (typeof destination !== 'string' || !destination.trim() || destination.trim().length > 120) {
          return reply(400, { message: 'Destination must be a short place name.' })
        }
        if (!Number.isSafeInteger(requirement) || requirement < 1) {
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
          selected.push(task)
        }

        // Read before commit: every bundle must still be free stock, and the
        // chosen tasks must cover the destination's blanket requirement.
        const rows = await Promise.all(selected.map(readBundle))
        for (const row of rows) {
          if (row.state !== 'AVAILABLE') {
            return reply(409, { message: row.task.bundleId + ' is no longer available.' })
          }
          if (row.item.missionState?.S) {
            return reply(409, { message: row.task.bundleId + ' is already committed to another mission.' })
          }
        }
        const committed = rows.reduce((sum, row) => sum + row.task.blankets, 0)
        if (committed < requirement) {
          return reply(400, {
            message: 'Selected pickups cover ' + committed + ' blankets, below the requirement of ' + requirement + '.',
          })
        }

        const missionId = 'mission-' + randomUUID()
        const now = new Date().toISOString()
        const missionItem = {
          missionId: { S: missionId },
          destination: { S: destination.trim() },
          requirement: { N: String(requirement) },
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
              ...rows.map(row => ({
                Update: {
                  TableName: table,
                  Key: { bundleId: { S: row.task.bundleId } },
                  UpdateExpression: 'SET #mission = :mission, #phase = :draft',
                  ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND attribute_not_exists(#mission) AND taskId = :task AND pointId = :point AND blankets = :count',
                  ExpressionAttributeNames: {
                    '#state': 'state', '#owner': 'owner', '#mission': 'missionId', '#phase': 'missionState',
                  },
                  ExpressionAttributeValues: {
                    ':available': { S: 'AVAILABLE' }, ':mission': { S: missionId }, ':draft': { S: 'DRAFT' },
                    ':task': { S: row.task.taskId }, ':point': { S: row.task.pointId },
                    ':count': { N: String(row.task.blankets) },
                  },
                },
              })),
            ],
          })
        } catch (error) {
          if (conditionalConflict(error)) {
            return reply(409, { message: 'Inventory changed while creating this mission. Review and retry.' })
          }
          throw error
        }
        return reply(201, missionView(missionItem, rows))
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

        // Approval is idempotent and never a state transition backwards: an
        // approved mission stays approved and cannot be revoked here.
        if (state === 'APPROVED') return reply(200, { ...(await loadMission(missionItem)), replay: true })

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
          if (conditionalConflict(error)) {
            return reply(409, { message: 'Mission changed while approving. Refresh and review.' })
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
      return reply(503, { message: 'Inventory could not be confirmed. Refresh before retrying.' })
    }
  }
}
