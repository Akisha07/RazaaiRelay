import { assess } from './assessment.js'
import { DISTRIBUTION_LOCATIONS, WEATHER_LINKS_BY_SITE_ID } from './locations.js'

// The pilot allows free-text destinations. Only explicit fictional demo sites
// can be linked to their local observation and to the mapped Open-Meteo city.
// Never guess coordinates for an arbitrary destination.
export function missionContext(destination, reports, forecasts, now = Date.now()) {
  const normalized = destination?.trim().toLowerCase()
  const site = normalized ? DISTRIBUTION_LOCATIONS.find(loc => loc.name.toLowerCase() === normalized) : null
  if (!site) return null
  const report = reports?.find(item => item.locationId === site.id)
  if (!report) return { site: site.name, demoCity: site.demoCity, note: 'No field observation is linked to this demo site.' }
  const result = assess(report, now, WEATHER_LINKS_BY_SITE_ID, forecasts)
  return {
    site: site.name,
    demoCity: site.demoCity,
    unmet: result.unmet,
    exposure: result.exposure,
    verified: result.verified && !result.stale,
    note: result.requiresConfirmation ? 'Needs coordinator verification' : 'Field report verified',
    reasons: result.reasons,
    weather: result.weather,
  }
}
