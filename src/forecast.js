// Weather helpers layered on the existing Open-Meteo integration in weather.js.
// Nothing here fetches, interpolates or invents a reading: every temperature
// comes from the hourly series Open-Meteo returned, and a missing or unusable
// series yields null so the interface can say "unavailable" instead of guessing.

import { IST_TIME_ZONE } from './weather.js'
import { weatherFreshnessHours } from './assessment.js'
import { forecastIdFor } from './geography.js'

// The overnight window runs 18:00 -> 08:00 IST across midnight.
export const OVERNIGHT_START_HOUR = 18
export const OVERNIGHT_END_HOUR = 8
export const OVERNIGHT_WINDOW_HOURS = 24 - OVERNIGHT_START_HOUR + OVERNIGHT_END_HOUR

const HOUR_MS = 3600000
const DAY_MS = 24 * HOUR_MS
// First-guess seed for the offset iteration below. Asia/Kolkata is +05:30.
const IST_BASELINE_OFFSET_MS = 5.5 * HOUR_MS

const istPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function epochMs(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getTime()
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return null
}

// Offset that applied to `epoch` in Asia/Kolkata, read from the platform tz
// database. Asia/Kolkata is a fixed +05:30 with no daylight saving, but
// deriving the offset means a future rule change cannot silently shift an hour.
function istOffsetMs(epoch) {
  const wholeSecond = Math.floor(epoch / 1000) * 1000
  const parts = {}
  for (const part of istPartsFormatter.formatToParts(new Date(wholeSecond))) {
    if (part.type !== 'literal') parts[part.type] = part.value
  }
  const wallClockAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  return wallClockAsUtc - wholeSecond
}

// Epoch milliseconds for an Asia/Kolkata wall-clock string such as
// '2026-12-17T18:00' (Open-Meteo's hourly `time` format, with or without
// seconds). Deterministic regardless of the machine's local time zone.
// Returns null for anything malformed so a caller can skip the reading
// instead of guessing at one.
export function istWallClockToEpoch(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/.exec(value)
  if (!match) return null
  const naive = Date.parse(`${match[1]}T${match[2]}:00Z`)
  if (!Number.isFinite(naive)) return null
  let epoch = naive - IST_BASELINE_OFFSET_MS
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = naive - istOffsetMs(epoch)
    if (next === epoch) break
    epoch = next
  }
  return epoch
}

// The overnight window in force at `at` (epoch ms).
// Before 08:00 IST the window opened the previous evening; from 08:00 to 18:00
// tonight's window is used; from 18:00 onwards the window that just opened.
// Returns epoch milliseconds so callers never re-derive a date by hand.
export function overnightWindow(at) {
  const instant = epochMs(at)
  if (instant === null) {
    throw new RangeError('A valid time is required for the overnight window.')
  }
  const offset = istOffsetMs(instant)
  const wallClock = instant + offset
  const startOfDay = Math.floor(wallClock / DAY_MS) * DAY_MS
  const hourOfDay = Math.floor((wallClock - startOfDay) / HOUR_MS)
  const evening = startOfDay + OVERNIGHT_START_HOUR * HOUR_MS
  const wallStart = hourOfDay < OVERNIGHT_END_HOUR ? evening - DAY_MS : evening
  return {
    start: wallStart - offset,
    end: wallStart + OVERNIGHT_WINDOW_HOURS * HOUR_MS - offset,
    timeZone: IST_TIME_ZONE,
  }
}

// Lowest temperature_2m reading between 18:00 and 08:00 IST across midnight.
//
// `hourly` is the raw Open-Meteo hourly object ({ time, temperature_2m }) as
// carried on a parsed location's `hourlySeries`. Hours with a missing or
// non-finite temperature, or an unreadable timestamp, are skipped. If no usable
// reading falls inside the window the result is null — never a substituted
// number. `samples` reports how many readings the minimum was taken from and
// `complete` says whether that covers the whole window, because a one-day
// forecast does not always reach into tomorrow's early hours.
export function overnightMinimum(hourly, { on = new Date() } = {}) {
  const times = Array.isArray(hourly?.time) ? hourly.time : []
  const temperatures = Array.isArray(hourly?.temperature_2m) ? hourly.temperature_2m : []
  if (times.length === 0 || temperatures.length === 0) return null
  const at = epochMs(on)
  if (at === null) return null

  const window = overnightWindow(at)
  const usable = Math.min(times.length, temperatures.length)
  let minimum = null
  let validAt = null
  let validTime = null
  let samples = 0

  for (let index = 0; index < usable; index += 1) {
    const instant = istWallClockToEpoch(times[index])
    const temperature = temperatures[index]
    if (instant === null || typeof temperature !== 'number' || !Number.isFinite(temperature)) continue
    if (instant < window.start || instant >= window.end) continue
    samples += 1
    if (minimum === null || temperature < minimum) {
      minimum = temperature
      validAt = instant
      validTime = times[index]
    }
  }

  if (minimum === null) return null
  return {
    minimum,
    validTime,
    validAt,
    windowStart: window.start,
    windowEnd: window.end,
    timeZone: IST_TIME_ZONE,
    samples,
    expectedSamples: OVERNIGHT_WINDOW_HOURS,
    complete: samples >= OVERNIGHT_WINDOW_HOURS,
    source: 'Open-Meteo hourly temperature_2m',
  }
}

// Is this hourly reading the current hour, a past hour, or a future forecast?
// Open-Meteo hourly values are hour buckets covering [validAt, validAt + 1h).
// Returns null when the timestamp or the clock is unusable.
export function classifyForecastHour(hourlyTime, now = new Date()) {
  const validAt = istWallClockToEpoch(hourlyTime)
  const at = epochMs(now)
  if (validAt === null || at === null) return null
  if (at < validAt) return 'future'
  if (at < validAt + HOUR_MS) return 'current'
  return 'past'
}

// Freshness of a forecast, keeping the two clocks apart:
//   validAt     — when the reading is for (the forecast validity hour)
//   retrievedAt — when we fetched it
// `forecastAgeMs` and `retrievalAgeMs` are reported separately and never
// subtracted from each other. `basis` records which clock `outdated` used, and
// with no usable clock at all the result is not stale rather than a guess.
export function forecastTiming({
  hourlyTime,
  retrievedAt,
  now = new Date(),
  maxAgeMs = weatherFreshnessHours * HOUR_MS,
} = {}) {
  const at = epochMs(now)
  const validAt = istWallClockToEpoch(hourlyTime)
  const retrievedAtMs = epochMs(retrievedAt)
  const basis = validAt !== null ? 'forecast-valid-time' : retrievedAtMs !== null ? 'retrieval-time' : null
  const reference = validAt ?? retrievedAtMs

  return {
    validAt,
    retrievedAt: retrievedAtMs,
    basis,
    forecastAgeMs: validAt !== null && at !== null ? at - validAt : null,
    retrievalAgeMs: retrievedAtMs !== null && at !== null ? at - retrievedAtMs : null,
    maxAgeMs,
    outdated: reference !== null && at !== null ? at - reference >= maxAgeMs : false,
  }
}

// One city forecast is shared by every site in that city. Returns null for an
// unknown place rather than falling back to some other city's numbers.
export function forecastForPlace(placeId, forecasts, extraPlaces) {
  const forecastId = forecastIdFor(placeId, extraPlaces)
  if (!forecastId || !Array.isArray(forecasts)) return null
  return forecasts.find(entry => entry?.id === placeId) ??
    forecasts.find(entry => entry?.id === forecastId) ?? null
}

export function overnightMinimumForPlace(placeId, forecasts, options) {
  const forecast = forecastForPlace(placeId, forecasts, options?.extraPlaces)
  if (!forecast) return null
  return overnightMinimum(forecast.hourlySeries, options)
}
