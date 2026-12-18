import { createHash } from 'node:crypto'

// Public routing hint, never a credential. Stable across volunteer replacements,
// different for a new mission even if it reuses the same physical bag.
export function labelCode(mission, task) {
  return createHash('sha256').update(JSON.stringify([
    mission.missionId.S, mission.destination.S, task.bundleId, task.pointId, task.blankets,
  ])).digest('hex').slice(0, 8).toUpperCase()
}

export function destinationWrites({ table, missionsTable, task, mission, link, item, subject, field, delivery }) {
  const now = new Date().toISOString()
  const destination = mission.destination.S
  const missionId = mission.missionId.S
  const guard = {
    TableName: missionsTable, Key: { missionId: mission.missionId },
    ConditionExpression: '#phase = :approved AND #dest = :dest AND #tasks = :tasks AND ' +
      (link ? 'requestId = :request AND siteId = :site AND missionCoverageQuantity = :quantity'
        : 'attribute_not_exists(requestId) AND attribute_not_exists(siteId)'),
    ExpressionAttributeNames: { '#phase': 'state', '#dest': 'destination', '#tasks': 'tasks' },
    ExpressionAttributeValues: {
      ':approved': { S: 'APPROVED' }, ':dest': mission.destination, ':tasks': mission.tasks,
      ...(link && { ':request': mission.requestId, ':site': mission.siteId, ':quantity': mission.missionCoverageQuantity }),
    },
  }
  const update = {
    TableName: table, Key: { bundleId: item.bundleId },
    ConditionExpression: '#state = :picked AND #owner = :actor AND assignmentId = :assignment AND claimId = :claim ' +
      'AND missionState = :approved AND missionId = :mission AND taskId = :task AND pointId = :point ' +
      'AND blankets = :count AND pickedUpAt = :collected AND attribute_not_exists(deliveredAt) ' +
      (item.arrivedAt ? 'AND arrivedAt = :arrival' : 'AND attribute_not_exists(arrivedAt)'),
    UpdateExpression: delivery
      ? 'SET #state = :done, deliveredAt = :now, deliveredBy = :actor, deliveryDestination = :dest' +
        (link ? ', deliverySiteId = :site' : '')
      : 'SET arrivedAt = :now, arrivedBy = :actor',
    ExpressionAttributeNames: { '#state': 'state', '#owner': 'owner' },
    ExpressionAttributeValues: {
      ':picked': { S: 'PICKED_UP' }, ':actor': { S: subject }, ':assignment': item.assignmentId,
      ':claim': item.claimId, ':approved': { S: 'APPROVED' }, ':mission': mission.missionId,
      ':task': item.taskId, ':point': item.pointId, ':count': item.blankets, ':collected': item.pickedUpAt,
      ':now': { S: now }, ...(item.arrivedAt && { ':arrival': item.arrivedAt }),
      ...(delivery && { ':done': { S: 'DELIVERED' }, ':dest': mission.destination,
        ...(link && { ':site': mission.siteId }) }),
    },
  }
  const text = (delivery ? 'Volunteer-reported handoff' : 'Volunteer-reported arrival') +
    ' · ' + task.blankets + ' blankets · ' + destination
  // Legacy destinations have no canonical site or associated request.
  const event = field.activity(link?.siteId ?? 'LEGACY#' + missionId, subject, text, {
    role: 'Volunteer', action: delivery ? 'deliver' : 'arrive', at: Date.parse(now),
    missionId, destination, bundleId: task.bundleId, quantity: task.blankets,
    ...(link && { requestId: link.requestId }),
  })
  return [{ ConditionCheck: guard }, { Update: update }, event]
}
