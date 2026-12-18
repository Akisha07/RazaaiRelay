import test from 'node:test'
import assert from 'node:assert/strict'
import {
  OVERNIGHT_END_HOUR,
  OVERNIGHT_START_HOUR,
  OVERNIGHT_WINDOW_HOURS,
  classifyForecastHour,
  forecastForPlace,
  forecastTiming,
  istWallClockToEpoch,
  overnightMinimum,
  overnightMinimumForPlace,
  overnightWindow,
} from '../src/forecast.js'
import { IST_TIME_ZONE, parseWeatherResponse } from '../src/weather.js'

const HOUR_MS = 3600000
// Parses an IST wall-clock string, with or without fractional seconds.
const ist = (iso) => Date.parse(/\.\d+$/.test(iso) ? `${iso}+05:30` : `${iso}:00+05:30`)

// Hourly readings spanning both sides of midnight. The coldest hour inside the
// 18:00-08:00 window is 03:00 the next morning. Two colder readings sit
// outside the window (16:00 today at 2.0 and 10:00 tomorrow at 1.0) so a
// window bug would pick them up instead.
const overnightSeries = {
  time: [
    '2026-12-17T16:00', '2026-12-17T17:00', '2026-12-17T18:00', '2026-12-17T19:00',
    '2026-12-17T20:00', '2026-12-17T21:00', '2026-12-17T22:00', '2026-12-17T23:00',
    '2026-12-18T00:00', '2026-12-18T01:00', '2026-12-18T02:00', '2026-12-18T03:00',
    '2026-12-18T04:00', '2026-12-18T05:00', '2026-12-18T06:00', '2026-12-18T07:00',
    '2026-12-18T08:00', '2026-12-18T09:00', '2026-12-18T10:00',
  ],
  temperature_2m: [
    2.0, 5.5, 7.2, 6.8, 6.1, 5.6, 5.1, 4.7,
    4.4, 4.1, 3.8, 3.1, 3.6, 4.2, 4.9, 5.4,
    6.0, 8.0, 1.0,
  ],
}

test('Asia/Kolkata wall-clock times convert to the correct instant', () => {
  assert.equal(IST_TIME_ZONE, 'Asia/Kolkata')
  assert.equal(istWallClockToEpoch('2026-12-17T18:00'), ist('2026-12-17T18:00'))
  assert.equal(istWallClockToEpoch('2026-12-17T18:00'), Date.parse('2026-12-17T12:30:00Z'))
  assert.equal(istWallClockToEpoch('2026-12-17T18:00:00'), ist('2026-12-17T18:00'))
  // 00:30 IST falls on the previous UTC day without shifting the IST date.
  assert.equal(new Date(istWallClockToEpoch('2026-12-18T00:30')).toISOString(), '2026-12-17T19:00:00.000Z')

  for (const bad of [null, undefined, 42, {}, '', '2026-12-17', '2026-12-17T18', '17-12-2026T18:00', '2026-13-45T18:00']) {
    assert.equal(istWallClockToEpoch(bad), null, String(bad))
  }
})

test('the overnight window follows the IST clock across midnight', () => {
  assert.equal(OVERNIGHT_START_HOUR, 18)
  assert.equal(OVERNIGHT_END_HOUR, 8)
  assert.equal(OVERNIGHT_WINDOW_HOURS, 14)

  // Mid-afternoon: tonight's window, still ahead of us.
  const daytime = overnightWindow(ist('2026-12-17T10:00'))
  assert.equal(new Date(daytime.start).toISOString(), '2026-12-17T12:30:00.000Z')
  assert.equal(new Date(daytime.end).toISOString(), '2026-12-18T02:30:00.000Z')
  assert.equal(daytime.timeZone, 'Asia/Kolkata')

  // After 18:00: the window that has just opened is the same one.
  const evening = overnightWindow(ist('2026-12-17T21:00'))
  assert.deepEqual([evening.start, evening.end], [daytime.start, daytime.end])

  // Before 08:00: the window opened the previous evening.
  const smallHours = overnightWindow(ist('2026-12-17T03:00'))
  assert.equal(new Date(smallHours.start).toISOString(), '2026-12-16T12:30:00.000Z')
  assert.equal(new Date(smallHours.end).toISOString(), '2026-12-17T02:30:00.000Z')

  assert.throws(() => overnightWindow('not-a-time'), /valid time/i)
  assert.throws(() => overnightWindow(NaN), /valid time/i)
  assert.throws(() => overnightWindow(null), /valid time/i)
})

test('overnight minimum crosses midnight using only readings inside the window', () => {
  const expected = {
    minimum: 3.1,
    validTime: '2026-12-18T03:00',
    validAt: ist('2026-12-18T03:00'),
    samples: OVERNIGHT_WINDOW_HOURS,
    complete: true,
  }

  // The same window is in force from the afternoon, from inside the evening
  // window, and during the small hours of the following day.
  for (const on of [ist('2026-12-17T10:00'), ist('2026-12-17T21:00'), ist('2026-12-18T03:00')]) {
    const result = overnightMinimum(overnightSeries, { on })
    assert.equal(result.minimum, expected.minimum)
    assert.equal(result.validTime, expected.validTime)
    assert.equal(result.validAt, expected.validAt)
    assert.equal(result.samples, expected.samples)
    assert.equal(result.expectedSamples, OVERNIGHT_WINDOW_HOURS)
    assert.equal(result.complete, expected.complete)
    assert.equal(result.timeZone, 'Asia/Kolkata')
    assert.equal(result.source, 'Open-Meteo hourly temperature_2m')
    assert.equal(new Date(result.windowStart).toISOString(), '2026-12-17T12:30:00.000Z')
    assert.equal(new Date(result.windowEnd).toISOString(), '2026-12-18T02:30:00.000Z')
    // The colder readings at 16:00 today and 10:00 tomorrow are outside the
    // window, so neither may become the overnight low.
    assert.ok(result.minimum > 1.0)
    assert.ok(result.minimum > 2.0)
  }

  // A one-day forecast can stop before the small hours: report the shortfall
  // honestly instead of pretending the window was covered.
  const eveningOnly = overnightMinimum(
    { time: overnightSeries.time.slice(0, 8), temperature_2m: overnightSeries.temperature_2m.slice(0, 8) },
    { on: ist('2026-12-17T10:00') },
  )
  assert.equal(eveningOnly.minimum, 4.7)
  assert.equal(eveningOnly.validTime, '2026-12-17T23:00')
  assert.equal(eveningOnly.samples, 6)
  assert.equal(eveningOnly.complete, false)
})

test('missing or invalid hourly data yields no minimum instead of a guess', () => {
  const on = ist('2026-12-17T21:00')
  assert.equal(overnightMinimum(undefined, { on }), null)
  assert.equal(overnightMinimum(null, { on }), null)
  assert.equal(overnightMinimum({}, { on }), null)
  assert.equal(overnightMinimum({ time: [], temperature_2m: [] }, { on }), null)
  assert.equal(overnightMinimum({ time: ['2026-12-17T21:00'] }, { on }), null)
  assert.equal(overnightMinimum({ temperature_2m: [3.1] }, { on }), null)

  for (const unusable of [null, NaN, 'cold', Infinity]) {
    assert.equal(
      overnightMinimum({ time: ['2026-12-17T21:00'], temperature_2m: [unusable] }, { on }),
      null,
      String(unusable),
    )
  }

  assert.equal(overnightMinimum({ time: ['nonsense'], temperature_2m: [3.1] }, { on }), null)
  assert.equal(overnightMinimum({ time: ['2026-12-17T10:00'], temperature_2m: [1.0] }, { on }), null)

  // Ragged arrays stop at the shorter one instead of reading past the end.
  const ragged = overnightMinimum(
    { time: ['2026-12-17T21:00', '2026-12-17T22:00'], temperature_2m: [5.5] },
    { on },
  )
  assert.equal(ragged.minimum, 5.5)
  assert.equal(ragged.samples, 1)
  assert.equal(ragged.complete, false)

  // An unusable review clock is not a forecast problem to paper over.
  assert.equal(overnightMinimum(overnightSeries, { on: 'not-a-time' }), null)
  assert.equal(overnightMinimum(overnightSeries, { on: new Date('invalid') }), null)
})

test('current conditions are distinguished from past and future forecasts', () => {
  const now = ist('2026-12-17T10:30')
  assert.equal(classifyForecastHour('2026-12-17T10:00', now), 'current')
  assert.equal(classifyForecastHour('2026-12-17T09:00', now), 'past')
  assert.equal(classifyForecastHour('2026-12-17T11:00', now), 'future')

  // An hourly value covers its whole hour: 11:00 is current until 12:00.
  assert.equal(classifyForecastHour('2026-12-17T11:00', ist('2026-12-17T11:59:59.999')), 'current')
  assert.equal(classifyForecastHour('2026-12-17T11:00', ist('2026-12-17T12:00')), 'past')
  assert.equal(classifyForecastHour('2026-12-17T12:00', ist('2026-12-17T11:59:59.999')), 'future')

  assert.equal(classifyForecastHour('not-a-time', now), null)
  assert.equal(classifyForecastHour(null, now), null)
  assert.equal(classifyForecastHour(undefined, now), null)
  assert.equal(classifyForecastHour('2026-12-17T10:00', 'not-a-time'), null)
  assert.equal(classifyForecastHour('2026-12-17T10:00', new Date('invalid')), null)
})

test('forecast validity time stays separate from retrieval time', () => {
  const now = ist('2026-12-17T15:00')
  const timing = forecastTiming({
    hourlyTime: '2026-12-17T12:00',
    retrievedAt: new Date(ist('2026-12-17T14:00')),
    now,
  })
  assert.equal(timing.validAt, ist('2026-12-17T12:00'))
  assert.equal(timing.retrievedAt, ist('2026-12-17T14:00'))
  // Three hours old as a forecast, one hour old as a fetch: never conflated.
  assert.equal(timing.forecastAgeMs, 3 * HOUR_MS)
  assert.equal(timing.retrievalAgeMs, 1 * HOUR_MS)
  assert.equal(timing.basis, 'forecast-valid-time')
  assert.equal(timing.outdated, true)

  const fresh = forecastTiming({
    hourlyTime: '2026-12-17T14:00',
    retrievedAt: new Date(ist('2026-12-17T14:30')),
    now,
  })
  assert.equal(fresh.forecastAgeMs, 1 * HOUR_MS)
  assert.equal(fresh.retrievalAgeMs, 30 * 60000)
  assert.equal(fresh.outdated, false)

  // Without a validity hour the retrieval clock is used, and says so.
  const noValidity = forecastTiming({ retrievedAt: new Date(ist('2026-12-17T13:00')), now })
  assert.equal(noValidity.validAt, null)
  assert.equal(noValidity.basis, 'retrieval-time')
  assert.equal(noValidity.forecastAgeMs, null)
  assert.equal(noValidity.retrievalAgeMs, 2 * HOUR_MS)
  assert.equal(noValidity.outdated, true)

  // With no usable clock at all, nothing is claimed to be stale.
  const nothing = forecastTiming({ now })
  assert.equal(nothing.basis, null)
  assert.equal(nothing.outdated, false)
  assert.equal(nothing.forecastAgeMs, null)
  assert.equal(nothing.retrievalAgeMs, null)

  // The caller may override the freshness budget without touching both clocks.
  const custom = forecastTiming({
    hourlyTime: '2026-12-17T14:00',
    retrievedAt: new Date(ist('2026-12-17T06:00')),
    now,
    maxAgeMs: 30 * HOUR_MS,
  })
  assert.equal(custom.maxAgeMs, 30 * HOUR_MS)
  assert.equal(custom.outdated, false)
})

test('nearby sites share their city forecast instead of getting their own numbers', () => {
  const delhiForecast = { id: 'delhi', name: 'Delhi', available: true, temperature2m: 14.2, hourlySeries: overnightSeries }
  const mumbaiForecast = { id: 'mumbai', name: 'Mumbai', available: true, temperature2m: 26.4, hourlySeries: { time: [], temperature_2m: [] } }
  const forecasts = [mumbaiForecast, delhiForecast]

  const shared = ['delhi-chandni-chowk', 'delhi-kashmere-gate', 'delhi-sarita-vihar']
    .map((id) => forecastForPlace(id, forecasts))
  assert.equal(shared[0], shared[1])
  assert.equal(shared[1], shared[2])
  assert.equal(shared[0].temperature2m, 14.2)

  assert.equal(forecastForPlace('mumbai-kurla', forecasts), mumbaiForecast)
  assert.equal(forecastForPlace('mumbai-kurla', forecasts).temperature2m, 26.4)

  // Unknown or legacy places fall back to nothing rather than a neighbour.
  assert.equal(forecastForPlace('railway-station-area', forecasts), null)
  assert.equal(forecastForPlace('delhi-chandni-chowk', []), null)
  assert.equal(forecastForPlace('delhi-chandni-chowk', undefined), null)
  assert.equal(forecastForPlace('delhi-chandni-chowk', 'not-a-list'), null)
})

test('a place reads its overnight minimum from the shared city series', () => {
  const forecasts = [
    { id: 'delhi', hourlySeries: overnightSeries },
    { id: 'mumbai', hourlySeries: { time: ['2026-12-17T10:00'], temperature_2m: [24.5] } },
  ]
  const on = ist('2026-12-17T21:00')

  assert.equal(overnightMinimumForPlace('delhi-chandni-chowk', forecasts, { on }).minimum, 3.1)
  // Both Delhi sites read the same series, so they report the same low.
  assert.equal(overnightMinimumForPlace('delhi-kashmere-gate', forecasts, { on }).minimum, 3.1)
  // The Mumbai reading sits outside that window, so there is no minimum to give.
  assert.equal(overnightMinimumForPlace('mumbai-kurla', forecasts, { on }), null)
  assert.equal(overnightMinimumForPlace('unknown-place', forecasts, { on }), null)
  assert.equal(overnightMinimumForPlace('delhi-sarita-vihar', [], { on }), null)
})

test('the existing Open-Meteo parse keeps its fields and now carries the hourly series', () => {
  const now = new Date('2026-12-17T05:22:05Z')
  const good = {
    hourly_units: { time: 'iso8601', temperature_2m: '°C', apparent_temperature: '°C' },
    hourly: {
      time: ['2026-12-17T10:00', '2026-12-17T11:00'],
      temperature_2m: [12.1, 11.4],
      apparent_temperature: [10.9, 10.1],
    },
    daily_units: { time: 'iso8601', temperature_2m_min: '°C' },
    daily: { time: ['2026-12-17'], temperature_2m_min: [9.0] },
  }
  const locations = [
    { id: 'delhi', name: 'Delhi', latitude: 28.6139, longitude: 77.209 },
    { id: 'mumbai', name: 'Mumbai', latitude: 19.076, longitude: 72.8777 },
  ]
  const result = parseWeatherResponse([{ unexpected: true }, good], { locations, now })

  const [broken, delhi] = result.locations
  assert.equal(result.source, 'Open-Meteo')
  assert.equal(result.retrievedAtLabel, '17 Dec 2026, 10:52:05 IST')
  assert.equal(broken.available, false)
  assert.deepEqual(broken.hourlySeries, { time: [], temperature_2m: [] })

  assert.equal(delhi.available, true)
  assert.equal(delhi.temperature2m, 12.1)
  assert.equal(delhi.apparentTemperature, 10.9)
  assert.equal(delhi.dailyMin, 9.0)
  assert.equal(delhi.forecastDateLabel, '17 Dec 2026 (IST)')
  assert.equal(delhi.hourlyTimeLabel, '10:00 IST')
  // The series is the raw Open-Meteo payload: Asia/Kolkata wall-clock strings
  // and the temperatures exactly as returned, ready for overnightMinimum.
  assert.deepEqual(delhi.hourlySeries, {
    time: ['2026-12-17T10:00', '2026-12-17T11:00'],
    temperature_2m: [12.1, 11.4],
  })
})
