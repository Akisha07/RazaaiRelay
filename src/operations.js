// The pilot has three indivisible packages. Enumerate their subsets, then
// prefer least excess, fewer pickups and finally ascending stable task IDs.
export function findSupplies(options, required) {
  if (!Number.isSafeInteger(required) || required < 1) throw new Error('Enter a positive whole number.')
  const free = options.filter(item => item.state === 'AVAILABLE' && item.missionState === null)
    .sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
  const available = free.reduce((sum, item) => sum + item.blankets, 0)
  if (available < required) return { available, shortage: required - available, packages: [], total: 0 }
  const choices = [{ total: 0, packages: [] }]
  for (const item of free) {
    choices.push(...choices.map(choice => ({
      total: choice.total + item.blankets,
      packages: [...choice.packages, item],
    })))
  }
  const best = choices.filter(choice => choice.total >= required).sort((a, b) => {
    const difference = a.total - b.total || a.packages.length - b.packages.length
    if (difference) return difference
    const index = a.packages.findIndex((item, i) => item.taskId !== b.packages[i].taskId)
    return index < 0 ? 0 : a.packages[index].taskId < b.packages[index].taskId ? -1 : 1
  })[0]
  return { ...best, available, shortage: 0, excess: best.total - required }
}

export function volunteerTasks(pickups) {
  return {
    available: pickups.filter(task => task.state === 'AVAILABLE' && task.missionState === 'APPROVED'),
    mine: pickups.filter(task => task.mine && ['CLAIMED', 'PICKED_UP'].includes(task.state)),
  }
}

export function overview({ inventory, options }) {
  const sum = field => inventory.reduce((count, point) => count + point[field], 0)
  return {
    total: sum('total'),
    free: sum('available'),
    committed: options.filter(task => task.missionState === 'DRAFT' || task.missionState === 'APPROVED')
      .reduce((count, task) => count + task.blankets, 0),
    waiting: volunteerTasks(options).available.length,
    claimed: options.filter(task => task.state === 'CLAIMED').length,
  }
}
