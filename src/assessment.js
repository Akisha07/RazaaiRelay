export const exposures = ['Outdoors', 'Partially sheltered', 'Indoors']
export const freshnessHours = 24

// Both times are Unix milliseconds. The caller supplies the clock for repeatable assessments.
export function validateObservation(report, now) {
  const { unmet, children, older, exposure, observedAt, verified } = report
  if (![unmet, children, older].every(n => Number.isSafeInteger(n) && n >= 0)) {
    return 'Enter a whole number of zero or more for each count.'
  }
  if (children + older > unmet) {
    return 'Children and adults aged 60+ together cannot exceed the total people lacking blankets.'
  }
  if (!exposures.includes(exposure)) return 'Select an exposure condition.'
  if (typeof verified !== 'boolean') return 'Select a verification status.'
  if (!Number.isFinite(new Date(observedAt).getTime()) || !Number.isInteger(observedAt) || observedAt > now) {
    return 'Enter a valid observation time that is not in the future.'
  }
  return null
}

export function assess(report, now, links = {}, forecasts = []) {
  const error = validateObservation(report, now)
  if (error) throw new RangeError(error)

  const { unmet, children, older, exposure, observedAt, verified, location } = report
  const stale = now - observedAt >= freshnessHours * 3600000
  const reasons = []
  if (!verified) reasons.push('Report unverified')
  if (stale) reasons.push('Report outdated')
  if (unmet === 0) {
    reasons.push('No unmet need reported')
  } else {
    reasons.push('Blankets needed')
    if (exposure === 'Outdoors') reasons.push('Outdoor exposure')
    if (exposure === 'Partially sheltered') reasons.push('Limited shelter')
    if (children) reasons.push(children + ' aged 0–5')
    if (older) reasons.push(older + ' aged 60+')
  }

  // A linked forecast is context only. No temperature triggers a risk classification.
  const id = Object.hasOwn(links, location) && links[location]
  const forecast = id && forecasts.find(item => item.id === id)
  let weather = id ? 'Weather unavailable' : 'Weather not linked'
  if (forecast?.available && Number.isFinite(forecast.temperature2m)) {
    weather = forecast.name + ' forecast ' + forecast.temperature2m + ' ' +
      forecast.units.temperature2m + ' · ' + forecast.hourlyTimeLabel
  }
  return { unmet, exposure, verified, stale, requiresConfirmation: stale || !verified, reasons, weather }
}
