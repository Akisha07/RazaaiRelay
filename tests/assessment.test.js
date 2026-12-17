import test from 'node:test'
import assert from 'node:assert/strict'
import { assess } from '../src/assessment.js'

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
