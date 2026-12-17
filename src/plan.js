export const inventory = 100
export const sites = [
  { name: 'Railway Station Area', icon: 'train', need: 50, picked: 10 },
  { name: 'Hospital Area', icon: 'hospital', need: 40, picked: 0 },
  { name: 'Construction Camp', icon: 'hat', need: 40, picked: 0 },
]
export const initialPlan = [40, 30, 30]
export const total = values => values.reduce((sum, n) => sum + n, 0)

// Keep pickups and still-needed assignments, then fill gaps in site order.
export function revise(plan, needs) {
  const next = sites.map(({ picked }, i) =>
    Math.max(picked, Math.min(plan[i], needs[i]))
  )
  let available = inventory - total(next)
  if (available < 0) throw new Error('Committed stock exceeds inventory')
  return next.map((amount, i) => {
    const add = Math.min(available, Math.max(0, needs[i] - amount))
    available -= add
    return amount + add
  })
}
