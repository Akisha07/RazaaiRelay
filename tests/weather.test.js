import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OPEN_METEO_ENDPOINT,
  WEATHER_LOCATIONS,
  buildWeatherUrl,
  fetchWeather,
  formatForecastDateIst,
  formatHourlyTimeIst,
  formatIstTimestamp,
  parseWeatherResponse,
} from '../src/weather.js'

function makeLocationPayload({
  date = '2026-12-17',
  hours = ['2026-12-17T09:00', '2026-12-17T10:00', '2026-12-17T11:00'],
  temps = [14.2, 16.5, 18.1],
  apparent = [13.0, 15.1, 16.8],
  dailyMin = 7.4,
} = {}) {
  return {
    hourly_units: {
      time: 'iso8601',
      temperature_2m: '°C',
      apparent_temperature: '°C',
    },
    hourly: {
      time: hours,
      temperature_2m: temps,
      apparent_temperature: apparent,
    },
    daily_units: {
      time: 'iso8601',
      temperature_2m_min: '°C',
    },
    daily: {
      time: [date],
      temperature_2m_min: [dailyMin],
    },
  }
}

test('buildWeatherUrl builds a single Open-Meteo request for Delhi, Jaipur, and Lucknow in IST', () => {
  const url = new URL(buildWeatherUrl())

  assert.equal(`${url.origin}${url.pathname}`, OPEN_METEO_ENDPOINT)
  assert.equal(url.searchParams.get('latitude'), '28.6139,26.9124,26.8467')
  assert.equal(url.searchParams.get('longitude'), '77.209,75.7873,80.9462')
  assert.equal(url.searchParams.get('hourly'), 'temperature_2m,apparent_temperature')
  assert.equal(url.searchParams.get('daily'), 'temperature_2m_min')
  assert.equal(url.searchParams.get('timezone'), 'Asia/Kolkata')
  assert.equal(url.searchParams.get('forecast_days'), '1')
  assert.equal(WEATHER_LOCATIONS.map((loc) => loc.name).join(','), 'Delhi,Jaipur,Lucknow')

  const twoDayUrl = new URL(buildWeatherUrl([
    { id: 'delhi', name: 'Delhi', latitude: 28.6139, longitude: 77.2090 },
    { id: 'mumbai', name: 'Mumbai', latitude: 19.0760, longitude: 72.8777 },
  ], { forecastDays: 2 }))
  assert.equal(twoDayUrl.searchParams.get('forecast_days'), '2')
  assert.equal(twoDayUrl.searchParams.get('latitude'), '28.6139,19.076')
})

test('parseWeatherResponse parses all three locations for current IST hour and formats IST dates', () => {
  // 2026-12-17T05:22:05Z === 2026-12-17 10:52:05 IST
  const now = new Date('2026-12-17T05:22:05Z')
  const payload = [
    makeLocationPayload({ temps: [12.1, 15.8, 17.4], apparent: [10.9, 14.3, 16.0], dailyMin: 7.2 }),
    makeLocationPayload({ temps: [13.5, 17.1, 19.0], apparent: [12.4, 15.9, 17.8], dailyMin: 8.6 }),
    makeLocationPayload({ temps: [11.0, 0, 16.2], apparent: [10.1, -1.2, 15.0], dailyMin: 0 }),
  ]

  const result = parseWeatherResponse(payload, { now })

  assert.equal(result.source, 'Open-Meteo')
  assert.equal(result.retrievedAtLabel, '17 Dec 2026, 10:52:05 IST')
  assert.equal(result.locations.length, 3)

  assert.equal(result.locations[0].name, 'Delhi')
  assert.equal(result.locations[0].available, true)
  assert.equal(result.locations[0].temperature2m, 15.8)
  assert.equal(result.locations[0].apparentTemperature, 14.3)
  assert.equal(result.locations[0].dailyMin, 7.2)
  assert.equal(result.locations[0].forecastDateLabel, '17 Dec 2026 (IST)')
  assert.equal(result.locations[0].hourlyTimeLabel, '10:00 IST')

  // Verify 0 °C is preserved as a real temperature and never treated as missing.
  assert.equal(result.locations[2].name, 'Lucknow')
  assert.equal(result.locations[2].temperature2m, 0)
  assert.equal(result.locations[2].apparentTemperature, -1.2)
  assert.equal(result.locations[2].dailyMin, 0)
})

test('parseWeatherResponse never substitutes fake numbers for null or invalid readings', () => {
  const now = new Date('2026-12-17T05:22:05Z')
  const payload = [
    makeLocationPayload({ temps: [12, null, 15], apparent: [11, 'bad', 14], dailyMin: null }),
    makeLocationPayload({ temps: [13, 16, 18], apparent: [12, 15, 17], dailyMin: 8.4 }),
    { unexpected: true },
  ]

  const result = parseWeatherResponse(payload, { now })

  assert.equal(result.locations[0].available, false)
  assert.equal(result.locations[0].temperature2m, null)
  assert.equal(result.locations[0].apparentTemperature, null)
  assert.equal(result.locations[0].dailyMin, null)

  assert.equal(result.locations[1].available, true)
  assert.equal(result.locations[1].temperature2m, 16)

  assert.equal(result.locations[2].available, false)
  assert.match(result.locations[2].error, /missing or invalid/i)
})

test('parseWeatherResponse rejects Open-Meteo error payloads and unexpected array shapes', () => {
  assert.throws(
    () => parseWeatherResponse({ error: true, reason: 'Invalid parameter' }),
    /Invalid parameter/,
  )
  assert.throws(
    () => parseWeatherResponse([makeLocationPayload()]),
    /Unexpected response format/,
  )
  assert.throws(
    () => parseWeatherResponse(null),
    /Unexpected response format/,
  )
  assert.throws(
    () => parseWeatherResponse([{}, {}, {}]),
    /unavailable/i,
  )
})

test('fetchWeather sends a single request and surfaces HTTP, JSON, and network errors', async () => {
  let calls = 0
  const now = new Date('2026-12-17T05:22:05Z')
  const payload = [
    makeLocationPayload(),
    makeLocationPayload(),
    makeLocationPayload(),
  ]

  const okResult = await fetchWeather({
    now,
    fetchImpl: async (url) => {
      calls += 1
      assert.ok(url.startsWith(OPEN_METEO_ENDPOINT))
      return {
        ok: true,
        status: 200,
        async json() {
          return payload
        },
      }
    },
  })

  assert.equal(calls, 1)
  assert.equal(okResult.locations.length, 3)

  await assert.rejects(
    () => fetchWeather({
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        async json() {
          return { error: true, reason: 'Bad coordinates' }
        },
      }),
    }),
    /Bad coordinates/,
  )

  await assert.rejects(
    () => fetchWeather({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        async json() {
          throw new SyntaxError('Unexpected token')
        },
      }),
    }),
    /unreadable JSON/i,
  )

  await assert.rejects(
    () => fetchWeather({
      fetchImpl: async () => {
        throw new Error('Network offline')
      },
    }),
    /Network offline/,
  )
})

test('IST formatters handle invalid inputs safely', () => {
  assert.equal(formatIstTimestamp(new Date('invalid')), null)
  assert.equal(formatForecastDateIst('not-a-date'), null)
  assert.equal(formatHourlyTimeIst('2026-12-17'), null)
  assert.equal(formatForecastDateIst('2026-12-17'), '17 Dec 2026 (IST)')
  assert.equal(formatHourlyTimeIst('2026-12-17T00:00'), '00:00 IST')
})
