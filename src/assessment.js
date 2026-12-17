export const exposures = ['Outdoors', 'Partially sheltered', 'Indoors']
export const freshnessHours = 24
export const weatherFreshnessHours = 2

function finiteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseForecastTimestampMs(forecast) {
  const candidates = []
  if (typeof forecast?.hourlyTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(forecast.hourlyTime)) {
    const ms = Date.parse(`${forecast.hourlyTime}:00+05:30`)
    if (Number.isFinite(ms)) candidates.push(ms)
  }
  if (forecast?.retrievedAt instanceof Date && Number.isFinite(forecast.retrievedAt.getTime())) {
    candidates.push(forecast.retrievedAt.getTime())
  } else if (typeof forecast?.retrievedAt === 'number' && Number.isFinite(forecast.retrievedAt)) {
    candidates.push(forecast.retrievedAt)
  }
  if (candidates.length === 0) return null
  return Math.min(...candidates)
}

function buildWeatherContext(report, now, links, forecasts) {
  const siteKey = report.locationId ?? report.location
  const id = Object.hasOwn(links, siteKey) && links[siteKey]
  if (!id) {
    return {
      weather: 'Weather not linked',
      weatherContext: {
        status: 'unlinked',
        locationId: null,
        city: null,
        temperature2m: null,
        apparentTemperature: null,
        units: { temperature2m: '°C', apparentTemperature: '°C' },
        validTimeLabel: null,
        forecastDateLabel: null,
        source: null,
        outdated: false,
      },
    }
  }

  const forecast = Array.isArray(forecasts) ? forecasts.find(item => item.id === id) : null
  const temp2m = finiteNumberOrNull(forecast?.temperature2m)
  const apparent = finiteNumberOrNull(forecast?.apparentTemperature)
  const units = {
    temperature2m: typeof forecast?.units?.temperature2m === 'string' ? forecast.units.temperature2m : '°C',
    apparentTemperature: typeof forecast?.units?.apparentTemperature === 'string' ? forecast.units.apparentTemperature : '°C',
  }

  if (!forecast?.available || temp2m === null) {
    return {
      weather: 'Weather unavailable',
      weatherContext: {
        status: 'unavailable',
        locationId: id,
        city: forecast?.name ?? null,
        temperature2m: null,
        apparentTemperature: null,
        units,
        validTimeLabel: null,
        forecastDateLabel: null,
        source: forecast?.source ?? null,
        outdated: false,
      },
    }
  }

  const forecastMs = parseForecastTimestampMs(forecast)
  const outdated = forecastMs !== null && now - forecastMs >= weatherFreshnessHours * 3600000
  const source = typeof forecast.source === 'string' && forecast.source ? forecast.source : 'Open-Meteo'
  const validTimeLabel = forecast.hourlyTimeLabel ?? null

  if (outdated) {
    const timeSuffix = validTimeLabel ? ` (${validTimeLabel})` : ''
    return {
      weather: `${forecast.name} forecast outdated${timeSuffix}`,
      weatherContext: {
        status: 'outdated',
        locationId: id,
        city: forecast.name,
        temperature2m: null,
        apparentTemperature: null,
        units,
        validTimeLabel,
        forecastDateLabel: forecast.forecastDateLabel ?? null,
        source,
        outdated: true,
      },
    }
  }

  const apparentSummary = apparent !== null
    ? ` · Feels like ${apparent} ${units.apparentTemperature}`
    : ''
  const timePart = validTimeLabel ? ` · ${validTimeLabel}` : ''
  return {
    weather: `${forecast.name} forecast ${temp2m} ${units.temperature2m}${apparentSummary}${timePart} · ${source}`,
    weatherContext: {
      status: 'linked',
      locationId: id,
      city: forecast.name,
      temperature2m: temp2m,
      apparentTemperature: apparent,
      units,
      validTimeLabel,
      forecastDateLabel: forecast.forecastDateLabel ?? null,
      source,
      outdated: false,
    },
  }
}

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

  const { unmet, children, older, exposure, observedAt, verified } = report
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
  const { weather, weatherContext } = buildWeatherContext(report, now, links, forecasts)
  return {
    unmet,
    exposure,
    verified,
    stale,
    requiresConfirmation: stale || !verified,
    reasons,
    weather,
    weatherContext,
  }
}
