import test from 'node:test'
import assert from 'node:assert/strict'
import { assess } from '../src/assessment.js'
import { DISTRIBUTION_LOCATIONS, WEATHER_LINKS_BY_SITE_ID } from '../src/locations.js'
import { initialPlan, revise, sites } from '../src/plan.js'

const now = Date.UTC(2026, 11, 17, 12)
const report = Object.freeze({
  location: 'Test site', unmet: 10, children: 4, older: 6,
  exposure: 'Outdoors', observedAt: now, verified: true,
})

test('age groups can cover the whole group without increasing need', () => {
  const result = assess(report, now)
  assert.equal(result.unmet, 10)
  assert.ok(result.reasons.includes('4 aged 0–5'))
  assert.ok(result.reasons.includes('6 aged 60+'))
})

test('rejects individual or combined age counts above unmet need', () => {
  for (const counts of [{ children: 11 }, { older: 11 }, { children: 5 }]) {
    assert.throws(() => assess({ ...report, ...counts }, now), /together cannot exceed/)
  }
})

test('all counts must be non-negative integers', () => {
  for (const key of ['unmet', 'children', 'older']) {
    for (const value of [-1, 1.5, NaN, null, '']) {
      assert.throws(() => assess({ ...report, [key]: value }, now), /whole number/)
    }
  }
})

test('exposure distinguishes outdoor, partial and indoor shelter', () => {
  assert.ok(assess(report, now).reasons.includes('Outdoor exposure'))
  const partial = assess({ ...report, exposure: 'Partially sheltered' }, now)
  assert.ok(partial.reasons.includes('Limited shelter'))
  const indoor = assess({ ...report, exposure: 'Indoors' }, now)
  assert.ok(!indoor.reasons.includes('Outdoor exposure'))
  assert.ok(!indoor.reasons.includes('Limited shelter'))
})

test('unverified reports require confirmation without dropping exposure reasons', () => {
  const result = assess({ ...report, verified: false }, now)
  assert.equal(result.requiresConfirmation, true)
  assert.ok(result.reasons.includes('Outdoor exposure'))
})

test('verified reports require confirmation starting at 24 hours', () => {
  const cutoff = now + 86400000
  assert.equal(assess(report, cutoff - 1).requiresConfirmation, false)
  const result = assess(report, cutoff)
  assert.equal(result.stale, true)
  assert.equal(result.requiresConfirmation, true)
  assert.ok(result.reasons.includes('Report outdated'))
})

test('malformed and future timestamps are rejected', () => {
  for (const observedAt of [NaN, null, now + 1]) {
    assert.throws(() => assess({ ...report, observedAt }, now), /observation time/)
  }
})

test('weather requires an explicit matching ID and a usable reading', () => {
  const links = { 'Test site': 'test-city' }
  const forecast = { id: 'test-city', available: true, temperature2m: 0,
    name: 'Test city', units: { temperature2m: '°C' }, hourlyTimeLabel: '10:00 IST' }
  assert.equal(assess(report, now, {}, [forecast]).weather, 'Weather not linked')
  assert.equal(assess(report, now, links).weather, 'Weather unavailable')
  for (const change of [{ id: 'other' }, { available: false }, { temperature2m: null }]) {
    assert.equal(assess(report, now, links, [{ ...forecast, ...change }]).weather, 'Weather unavailable')
  }
  assert.match(assess(report, now, links, [forecast]).weather, /0 °C/)
})

test('zero need has no affected groups and still requires verification', () => {
  const result = assess({ ...report, unmet: 0, children: 0, older: 0, verified: false }, now)
  assert.equal(result.unmet, 0)
  assert.equal(result.requiresConfirmation, true)
  assert.deepEqual(result.reasons, ['Report unverified', 'No unmet need reported'])
})

test('editing a report reassesses it without mutating earlier results', () => {
  const before = assess(report, now)
  const after = assess({ ...report, unmet: 6, children: 0, verified: false }, now)
  assert.equal(before.unmet, 10)
  assert.equal(before.requiresConfirmation, false)
  assert.equal(after.unmet, 6)
  assert.equal(after.requiresConfirmation, true)
  assert.ok(!after.reasons.includes('4 aged 0–5'))
})

test('shared location config maps each distribution site ID to its demo city coordinates', () => {
  assert.deepEqual(
    DISTRIBUTION_LOCATIONS.map(({ id, name, weatherLocationId, demoCity, latitude, longitude, isDemoMapping }) => ({
      id, name, weatherLocationId, demoCity, latitude, longitude, isDemoMapping,
    })),
    [
      {
        id: 'railway-station-area',
        name: 'Railway Station Area',
        weatherLocationId: 'delhi',
        demoCity: 'Delhi',
        latitude: 28.6139,
        longitude: 77.2090,
        isDemoMapping: true,
      },
      {
        id: 'hospital-area',
        name: 'Hospital Area',
        weatherLocationId: 'jaipur',
        demoCity: 'Jaipur',
        latitude: 26.9124,
        longitude: 75.7873,
        isDemoMapping: true,
      },
      {
        id: 'construction-camp',
        name: 'Construction Camp',
        weatherLocationId: 'lucknow',
        demoCity: 'Lucknow',
        latitude: 26.8467,
        longitude: 80.9462,
        isDemoMapping: true,
      },
    ],
  )
  assert.deepEqual(WEATHER_LINKS_BY_SITE_ID, {
    'railway-station-area': 'delhi',
    'hospital-area': 'jaipur',
    'construction-camp': 'lucknow',
  })
})

test('assessments link forecasts by stable site ID regardless of forecast array order', () => {
  const istNow = Date.parse('2026-12-17T12:25:00+05:30')
  // Deliberately pass forecasts in reverse/shuffled order to prove ID matching is used, not array position.
  const forecasts = [
    {
      id: 'lucknow',
      name: 'Lucknow',
      available: true,
      temperature2m: 14.2,
      apparentTemperature: 12.8,
      hourlyTime: '2026-12-17T12:00',
      hourlyTimeLabel: '12:00 IST',
      units: { temperature2m: '°C', apparentTemperature: '°C' },
      source: 'Open-Meteo',
      retrievedAt: new Date(istNow),
    },
    {
      id: 'delhi',
      name: 'Delhi',
      available: true,
      temperature2m: 16.5,
      apparentTemperature: 15.1,
      hourlyTime: '2026-12-17T12:00',
      hourlyTimeLabel: '12:00 IST',
      units: { temperature2m: '°C', apparentTemperature: '°C' },
      source: 'Open-Meteo',
      retrievedAt: new Date(istNow),
    },
    {
      id: 'jaipur',
      name: 'Jaipur',
      available: true,
      temperature2m: 18.0,
      apparentTemperature: 16.9,
      hourlyTime: '2026-12-17T12:00',
      hourlyTimeLabel: '12:00 IST',
      units: { temperature2m: '°C', apparentTemperature: '°C' },
      source: 'Open-Meteo',
      retrievedAt: new Date(istNow),
    },
  ]

  const railway = assess(
    { locationId: 'railway-station-area', location: 'Railway Station Area', unmet: 50, children: 6, older: 8, exposure: 'Outdoors', observedAt: istNow, verified: true },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    forecasts,
  )
  const hospital = assess(
    { locationId: 'hospital-area', location: 'Hospital Area', unmet: 40, children: 4, older: 10, exposure: 'Indoors', observedAt: istNow, verified: true },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    forecasts,
  )
  const camp = assess(
    { locationId: 'construction-camp', location: 'Construction Camp', unmet: 40, children: 7, older: 2, exposure: 'Partially sheltered', observedAt: istNow, verified: false },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    forecasts,
  )

  assert.equal(railway.weatherContext.city, 'Delhi')
  assert.equal(railway.weatherContext.temperature2m, 16.5)
  assert.equal(railway.weatherContext.apparentTemperature, 15.1)
  assert.equal(railway.weatherContext.validTimeLabel, '12:00 IST')
  assert.equal(railway.weatherContext.source, 'Open-Meteo')

  assert.equal(hospital.weatherContext.city, 'Jaipur')
  assert.equal(hospital.weatherContext.temperature2m, 18.0)

  assert.equal(camp.weatherContext.city, 'Lucknow')
  assert.equal(camp.weatherContext.temperature2m, 14.2)
})

test('outdated and partial weather data are handled honestly without inventing readings', () => {
  const istNow = Date.parse('2026-12-17T15:30:00+05:30')
  const staleForecast = {
    id: 'delhi',
    name: 'Delhi',
    available: true,
    temperature2m: 14.0,
    apparentTemperature: 12.5,
    hourlyTime: '2026-12-17T12:00',
    hourlyTimeLabel: '12:00 IST',
    units: { temperature2m: '°C', apparentTemperature: '°C' },
    source: 'Open-Meteo',
    retrievedAt: new Date('2026-12-17T12:15:00+05:30'),
  }
  const missingApparentForecast = {
    id: 'jaipur',
    name: 'Jaipur',
    available: true,
    temperature2m: 17.4,
    apparentTemperature: null,
    hourlyTime: '2026-12-17T15:00',
    hourlyTimeLabel: '15:00 IST',
    units: { temperature2m: '°C', apparentTemperature: '°C' },
    source: 'Open-Meteo',
    retrievedAt: new Date(istNow),
  }

  const railway = assess(
    { locationId: 'railway-station-area', location: 'Railway Station Area', unmet: 50, children: 6, older: 8, exposure: 'Outdoors', observedAt: istNow, verified: true },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    [staleForecast, missingApparentForecast],
  )
  assert.equal(railway.weatherContext.status, 'outdated')
  assert.equal(railway.weatherContext.outdated, true)
  assert.equal(railway.weatherContext.temperature2m, null)
  assert.equal(railway.weatherContext.apparentTemperature, null)
  assert.match(railway.weather, /outdated/i)

  const hospital = assess(
    { locationId: 'hospital-area', location: 'Hospital Area', unmet: 40, children: 4, older: 10, exposure: 'Indoors', observedAt: istNow, verified: true },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    [staleForecast, missingApparentForecast],
  )
  assert.equal(hospital.weatherContext.status, 'linked')
  assert.equal(hospital.weatherContext.temperature2m, 17.4)
  assert.equal(hospital.weatherContext.apparentTemperature, null)

  const camp = assess(
    { locationId: 'construction-camp', location: 'Construction Camp', unmet: 40, children: 7, older: 2, exposure: 'Partially sheltered', observedAt: istNow, verified: false },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    [staleForecast, missingApparentForecast],
  )
  assert.equal(camp.weatherContext.status, 'unavailable')
  assert.equal(camp.weatherContext.temperature2m, null)
})

test('observations and linked weather forecasts leave planning demand and allocations unchanged', () => {
  const istNow = Date.parse('2026-12-17T12:25:00+05:30')
  const baselineNeeds = sites.map(site => site.need)
  const baselineApproved = [...initialPlan]
  const extremeForecast = {
    id: 'delhi',
    name: 'Delhi',
    available: true,
    temperature2m: -2.0,
    apparentTemperature: -6.0,
    hourlyTime: '2026-12-17T12:00',
    hourlyTimeLabel: '12:00 IST',
    units: { temperature2m: '°C', apparentTemperature: '°C' },
    source: 'Open-Meteo',
    retrievedAt: new Date(istNow),
  }

  assess(
    { locationId: 'railway-station-area', location: 'Railway Station Area', unmet: 95, children: 20, older: 15, exposure: 'Outdoors', observedAt: istNow, verified: true },
    istNow,
    WEATHER_LINKS_BY_SITE_ID,
    [extremeForecast],
  )

  assert.deepEqual(sites.map(site => site.need), baselineNeeds)
  assert.deepEqual(initialPlan, baselineApproved)
  assert.deepEqual(revise(initialPlan, baselineNeeds), [40, 30, 30])
})
