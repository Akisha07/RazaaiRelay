export const points = [
  { id: 'cp-maple', name: 'Maple Community Hall' },
  { id: 'cp-cedar', name: 'Cedar Depot' },
]

// Fixed one-to-one task/bundle pairs. Only custody changes during this pilot.
export const tasks = [
  { taskId: 'pick-001', bundleId: 'bundle-001', pointId: 'cp-maple', blankets: 6 },
  { taskId: 'pick-002', bundleId: 'bundle-002', pointId: 'cp-maple', blankets: 4 },
  { taskId: 'pick-003', bundleId: 'bundle-003', pointId: 'cp-cedar', blankets: 8 },
]

export function seedItem(task) {
  return {
    bundleId: { S: task.bundleId }, taskId: { S: task.taskId },
    pointId: { S: task.pointId }, blankets: { N: String(task.blankets) },
    state: { S: 'AVAILABLE' },
    ...(task.cityId && { cityId: { S: task.cityId }, demo: { BOOL: true }, code: { S: task.code } }),
  }
}
