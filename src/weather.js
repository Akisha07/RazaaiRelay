import { WEATHER_LOCATIONS } from './locations.js'

export const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast'
export const IST_TIME_ZONE = 'Asia/Kolkata'

export { WEATHER_LOCATIONS }

const istPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const istTimestampFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIME_ZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

const istDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIME_ZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})

const istTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function getFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function getIstDateParts(date) {
  const parts = istPartsFormatter.formatToParts(date)
  const map = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value
    }
  }
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: map.hour,
    hourSuffix: `T${map.hour}:00`,
  }
}

export function formatIstTimestamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return null
  }
  return `${istTimestampFormatter.format(date)} IST`
}

export function formatForecastDateIst(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return null
  }
  const parsed = new Date(`${isoDate}T00:00:00+05:30`)
  if (Number.isNaN(parsed.getTime())) {
    return null
  }
  return `${istDateFormatter.format(parsed)} (IST)`
}

export function formatHourlyTimeIst(isoDateTime) {
  if (typeof isoDateTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(isoDateTime)) {
    return null
  }
  const parsed = new Date(`${isoDateTime}:00+05:30`)
  if (Number.isNaN(parsed.getTime())) {
    return null
  }
  return `${istTimeFormatter.format(parsed)} IST`
}

export function buildWeatherUrl(locations = WEATHER_LOCATIONS, { forecastDays = 1 } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) {
    throw new Error('At least one weather location is required.')
  }
  const params = new URLSearchParams({
    latitude: locations.map((loc) => loc.latitude).join(','),
    longitude: locations.map((loc) => loc.longitude).join(','),
    hourly: 'temperature_2m,apparent_temperature',
    daily: 'temperature_2m_min',
    timezone: IST_TIME_ZONE,
    forecast_days: String(forecastDays),
  })
  return `${OPEN_METEO_ENDPOINT}?${params.toString()}`
}

function selectDailyIndex(dailyTimes, targetDate) {
  if (!Array.isArray(dailyTimes) || dailyTimes.length === 0) {
    return -1
  }
  const exactIndex = dailyTimes.indexOf(targetDate)
  if (exactIndex !== -1) {
    return exactIndex
  }
  return typeof dailyTimes[0] === 'string' ? 0 : -1
}

function selectHourlyIndex(hourlyTimes, forecastDate, targetHourSuffix) {
  if (!Array.isArray(hourlyTimes) || hourlyTimes.length === 0) {
    return -1
  }
  if (typeof forecastDate === 'string') {
    const exactKey = `${forecastDate}${targetHourSuffix}`
    const exactIndex = hourlyTimes.indexOf(exactKey)
    if (exactIndex !== -1) {
      return exactIndex
    }
    const sameDayCandidates = []
    for (let i = 0; i < hourlyTimes.length; i += 1) {
      if (typeof hourlyTimes[i] === 'string' && hourlyTimes[i].startsWith(`${forecastDate}T`)) {
        sameDayCandidates.push(i)
      }
    }
    if (sameDayCandidates.length > 0) {
      let bestIndex = sameDayCandidates[0]
      for (const idx of sameDayCandidates) {
        if (hourlyTimes[idx] <= exactKey) {
          bestIndex = idx
        }
      }
      return bestIndex
    }
  }
  return -1
}

function parseLocationEntry(entry, location, istParts) {
  if (!isPlainObject(entry)) {
    return {
      ...location,
      available: false,
      error: 'Location forecast payload is missing or malformed.',
      forecastDate: null,
      forecastDateLabel: null,
      hourlyTime: null,
      hourlyTimeLabel: null,
      temperature2m: null,
      apparentTemperature: null,
      dailyMin: null,
      hourlySeries: { time: [], temperature_2m: [] },
      units: { temperature2m: '°C', apparentTemperature: '°C', dailyMin: '°C' },
    }
  }

  if (entry.error === true) {
    return {
      ...location,
      available: false,
      error: typeof entry.reason === 'string' && entry.reason.trim()
        ? entry.reason.trim()
        : 'Open-Meteo returned an error for this location.',
      forecastDate: null,
      forecastDateLabel: null,
      hourlyTime: null,
      hourlyTimeLabel: null,
      temperature2m: null,
      apparentTemperature: null,
      dailyMin: null,
      hourlySeries: { time: [], temperature_2m: [] },
      units: { temperature2m: '°C', apparentTemperature: '°C', dailyMin: '°C' },
    }
  }

  const daily = isPlainObject(entry.daily) ? entry.daily : null
  const hourly = isPlainObject(entry.hourly) ? entry.hourly : null

  const dailyTimes = daily && Array.isArray(daily.time) ? daily.time : []
  const dailyMins = daily && Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : []
  const dayIdx = selectDailyIndex(dailyTimes, istParts.date)

  const forecastDate = dayIdx !== -1 && typeof dailyTimes[dayIdx] === 'string' ? dailyTimes[dayIdx] : null
  const forecastDateLabel = formatForecastDateIst(forecastDate)
  const dailyMin = dayIdx !== -1 ? getFiniteNumber(dailyMins[dayIdx]) : null

  const hourlyTimes = hourly && Array.isArray(hourly.time) ? hourly.time : []
  const hourlyTemps = hourly && Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m : []
  const hourlyApparent = hourly && Array.isArray(hourly.apparent_temperature) ? hourly.apparent_temperature : []

  // The full hourly series survives parsing so callers can read hours other
  // than the current one (for example the 18:00-08:00 overnight minimum).
  // It is the raw Open-Meteo data: Asia/Kolkata wall-clock strings and the
  // temperatures exactly as returned, with nothing filled in or dropped.
  const hourlySeries = { time: [...hourlyTimes], temperature_2m: [...hourlyTemps] }

  const hourIdx = selectHourlyIndex(hourlyTimes, forecastDate ?? istParts.date, istParts.hourSuffix)
  const hourlyTime = hourIdx !== -1 && typeof hourlyTimes[hourIdx] === 'string' ? hourlyTimes[hourIdx] : null
  const hourlyTimeLabel = formatHourlyTimeIst(hourlyTime)
  const effectiveDate = forecastDate ?? (hourlyTime ? hourlyTime.slice(0, 10) : null)
  const effectiveDateLabel = forecastDateLabel ?? formatForecastDateIst(effectiveDate)
  const temperature2m = hourIdx !== -1 ? getFiniteNumber(hourlyTemps[hourIdx]) : null
  const apparentTemperature = hourIdx !== -1 ? getFiniteNumber(hourlyApparent[hourIdx]) : null

  const hourlyUnits = isPlainObject(entry.hourly_units) ? entry.hourly_units : {}
  const dailyUnits = isPlainObject(entry.daily_units) ? entry.daily_units : {}
  const units = {
    temperature2m: typeof hourlyUnits.temperature_2m === 'string' ? hourlyUnits.temperature_2m : '°C',
    apparentTemperature: typeof hourlyUnits.apparent_temperature === 'string' ? hourlyUnits.apparent_temperature : '°C',
    dailyMin: typeof dailyUnits.temperature_2m_min === 'string' ? dailyUnits.temperature_2m_min : '°C',
  }

  const hasAnyMetric = temperature2m !== null || apparentTemperature !== null || dailyMin !== null

  return {
    ...location,
    available: hasAnyMetric,
    error: hasAnyMetric ? null : 'Forecast fields are missing or invalid in the Open-Meteo response.',
    forecastDate: effectiveDate,
    forecastDateLabel: effectiveDateLabel,
    hourlyTime,
    hourlyTimeLabel,
    hourlySeries,
    temperature2m,
    apparentTemperature,
    dailyMin,
    units,
  }
}

export function parseWeatherResponse(payload, { locations = WEATHER_LOCATIONS, now = new Date() } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) {
    throw new Error('At least one weather location is required.')
  }

  if (isPlainObject(payload) && payload.error === true) {
    const reason = typeof payload.reason === 'string' && payload.reason.trim()
      ? payload.reason.trim()
      : 'Open-Meteo returned an error response.'
    throw new Error(reason)
  }

  const entries = locations.length === 1 && isPlainObject(payload) ? [payload] : payload
  if (!Array.isArray(entries) || entries.length !== locations.length) {
    throw new Error('Unexpected response format from Open-Meteo.')
  }

  const validNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const istParts = getIstDateParts(validNow)
  const parsedLocations = locations.map((loc, index) => ({
    ...parseLocationEntry(entries[index], loc, istParts),
    source: 'Open-Meteo',
    retrievedAt: validNow,
  }))

  if (parsedLocations.every((item) => !item.available)) {
    throw new Error('Weather data is unavailable: no valid forecast readings were returned.')
  }

  return {
    source: 'Open-Meteo',
    retrievedAt: validNow,
    retrievedAtLabel: formatIstTimestamp(validNow),
    locations: parsedLocations,
  }
}

export async function fetchWeather({
  locations = WEATHER_LOCATIONS,
  forecastDays = 1,
  fetchImpl = globalThis.fetch,
  signal,
  now,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is not available in this environment.')
  }

  const url = buildWeatherUrl(locations, { forecastDays })
  const response = await fetchImpl(url, { signal })

  let payload
  try {
    payload = await response.json()
  } catch {
    if (!response.ok) {
      throw new Error(`Open-Meteo request failed with status ${response.status}.`)
    }
    throw new Error('Open-Meteo returned an unreadable JSON response.')
  }

  if (!response.ok) {
    const reason = isPlainObject(payload) && typeof payload.reason === 'string' && payload.reason.trim()
      ? payload.reason.trim()
      : `Open-Meteo request failed with status ${response.status}.`
    throw new Error(reason)
  }

  return parseWeatherResponse(payload, { locations, now: now ?? new Date() })
}
