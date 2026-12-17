import { sites } from './plan.js'

const sampleObservationsBySiteId = {
  'railway-station-area': { children: 6, older: 8, exposure: 'Outdoors', verified: true, hours: 2 },
  'hospital-area': { children: 4, older: 10, exposure: 'Indoors', verified: true, hours: 26 },
  'construction-camp': { children: 7, older: 2, exposure: 'Partially sheltered', verified: false, hours: 3 },
}

export function initialReports(now) {
  return sites.map(({ id, name, need }) => {
    const { hours, ...fields } = sampleObservationsBySiteId[id]
    return { locationId: id, location: name, unmet: need, observedAt: now - hours * 3600000, ...fields }
  })
}
// The explicit demo action changes planning demand, never the approved quantities.
export function stationUpdate(plan, reports, now) {
  const id = 'railway-station-area'
  const sample = initialReports(now).find(item => item.locationId === id)
  const needs = sites.map((site, i) => site.id === id ? 20 : plan.needs[i])
  const observations = reports.map(report => report.locationId === id
    ? { ...sample, unmet: 20, observedAt: now }
    : report)
  return { updated: { ...plan, needs, drift: true }, observations }
}
