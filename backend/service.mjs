import { points, tasks } from './catalog.mjs'

function reply(statusCode, data) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(data),
  }
}

function checkItem(task, item) {
  const state = item?.state?.S
  if (item?.taskId?.S !== task.taskId || item.bundleId?.S !== task.bundleId ||
      item.pointId?.S !== task.pointId || item.blankets?.N !== String(task.blankets) ||
      !['AVAILABLE', 'CLAIMED', 'PICKED_UP'].includes(state) ||
      (state === 'AVAILABLE' && item.owner) || (state === 'CLAIMED' && !item.owner?.S)) {
    throw new Error('Missing or inconsistent inventory')
  }
  return state
}

export function createHandler(db, table, clientId) {
  const key = task => ({ TableName: table, Key: { bundleId: { S: task.bundleId } } })
  const read = async task => (await db.getItem({ ...key(task), ConsistentRead: true })).Item

  return async event => {
    // Only the JWT-authorized API Gateway integration may invoke this function.
    const claims = event.requestContext?.authorizer?.jwt?.claims
    if (!clientId || claims?.client_id !== clientId || claims.token_use !== 'access' ||
        typeof claims.sub !== 'string' || !claims.sub.trim()) {
      return reply(401, { message: 'Volunteer sign-in required.' })
    }
    const volunteer = claims.sub
    try {
      if (event.routeKey === 'GET /pickups') {
        const pickups = await Promise.all(tasks.map(async task => {
          const item = await read(task)
          return { ...task, state: checkItem(task, item), mine: item.owner?.S === volunteer }
        }))
        const collectionPoints = points.map(point => ({
          ...point,
          available: pickups.filter(p => p.pointId === point.id && p.state === 'AVAILABLE')
            .reduce((sum, p) => sum + p.blankets, 0),
        }))
        return reply(200, { collectionPoints, pickups })
      }

      if (event.routeKey !== 'POST /pickups/{taskId}/claim') return reply(404, { message: 'Unknown route.' })
      if (event.body) return reply(400, { message: 'Send an empty claim. Identity comes from sign-in.' })
      const task = tasks.find(t => t.taskId === event.pathParameters?.taskId)
      if (!task) return reply(404, { message: 'Unknown pickup task.' })

      // One atomic write owns both the task and its indivisible bundle. No counter to decrement.
      const claimed = replay => reply(200, { ...task, state: 'CLAIMED', mine: true, replay })
      try {
        await db.updateItem({
          ...key(task),
          UpdateExpression: 'SET #state = :claimed, #owner = :volunteer',
          ConditionExpression: '#state = :available AND attribute_not_exists(#owner) AND taskId = :task AND pointId = :point AND blankets = :count',
          ExpressionAttributeNames: { '#state': 'state', '#owner': 'owner' },
          ExpressionAttributeValues: {
            ':available': { S: 'AVAILABLE' }, ':claimed': { S: 'CLAIMED' },
            ':volunteer': { S: volunteer }, ':task': { S: task.taskId },
            ':point': { S: task.pointId }, ':count': { N: String(task.blankets) },
          },
        })
        return claimed(false)
      } catch (error) {
        if (error.name !== 'ConditionalCheckFailedException') throw error
        const item = await read(task)
        const state = checkItem(task, item)
        if (state === 'PICKED_UP') return reply(409, { message: 'This bundle was already picked up.' })
        if (state !== 'CLAIMED') throw error
        if (item.owner.S === volunteer) return claimed(true)
        return reply(409, { message: 'Another volunteer already claimed this bundle.' })
      }
    } catch {
      return reply(503, { message: 'Inventory could not be confirmed. Refresh before retrying.' })
    }
  }
}
