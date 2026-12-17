import test from 'node:test'
import assert from 'node:assert/strict'
import { missionContext } from '../src/missionContext.js'

const now = Date.parse('2026-12-17T12:00:00Z')
const reports = [{ locationId: 'railway-station-area', unmet: 18, children: 2, older: 3,
  exposure: 'Outdoors', observedAt: now - 3600000, verified: true }]

test('only explicitly mapped demo destinations receive local field and live weather context', () => {
  assert.equal(missionContext('Park', reports, [], now), null)
  const context = missionContext('Railway Station Area', reports, [], now)
  assert.equal(context.site, 'Railway Station Area')
  assert.equal(context.unmet, 18)
  assert.equal(context.verified, true)
  assert.match(context.weather, /Weather unavailable/)
})

test('stale or unverified field observations are labelled for confirmation', () => {
  const stale = [{ ...reports[0], observedAt: now - 26 * 3600000 }]
  const context = missionContext('Railway Station Area', stale, [], now)
  assert.equal(context.verified, false)
  assert.match(context.note, /verification/)
})

test('missionContext matches destination case-insensitively and surfaces linked Open-Meteo weather', () => {
  const forecasts = [{
    id: 'delhi',
    name: 'Delhi',
    available: true,
    temperature2m: 15.2,
    apparentTemperature: 13.8,
    hourlyTime: '2026-12-17T17:00',
    hourlyTimeLabel: '17:00 IST',
    units: { temperature2m: '°C', apparentTemperature: '°C' },
    source: 'Open-Meteo',
    retrievedAt: new Date(now),
  }]
  const context = missionContext('  railway station area ', reports, forecasts, now)
  assert.equal(context.site, 'Railway Station Area')
  assert.equal(context.demoCity, 'Delhi')
  assert.match(context.weather, /Delhi forecast 15\.2 °C/)
  assert.match(context.weather, /Feels like 13\.8 °C/)
  assert.match(context.weather, /17:00 IST/)
  assert.match(context.weather, /Open-Meteo/)
})
