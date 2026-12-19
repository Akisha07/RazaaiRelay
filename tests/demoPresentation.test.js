import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FEATURED_DEMO_SITE_IDS,
  buildCustodyTimeline,
  filterDemoSites,
  loadBrowserHiddenSites,
  saveBrowserHiddenSites,
  splitMissionHistory,
} from '../src/demoPresentation.js'

test('featured demo scope displays the four configured Delhi/Mumbai demo sites while preserving All sites', () => {
  assert.deepEqual(FEATURED_DEMO_SITE_IDS, [
    'delhi-chandni-chowk',
    'delhi-kashmere-gate',
    'mumbai-andheri-east',
    'mumbai-kurla',
  ])

  const delhiRows = [
    { site: { id: 'delhi-chandni-chowk', area: 'Chandni Chowk' } },
    { site: { id: 'delhi-kashmere-gate', area: 'Kashmere Gate' } },
    { site: { id: 'delhi-sarita-vihar', area: 'Sarita Vihar' } },
  ]
  const mumbaiRows = [
    { site: { id: 'mumbai-andheri-east', area: 'Andheri East' } },
    { site: { id: 'mumbai-kurla', area: 'Kurla' } },
    { site: { id: 'mumbai-worli', area: 'Worli' } },
    { site: { id: 'mumbai-site-test-1', area: 'Test 1' } },
  ]

  const featuredDelhi = filterDemoSites({ rows: delhiRows, scope: 'featured' })
  assert.deepEqual(featuredDelhi.visibleRows.map(r => r.site.id), ['delhi-chandni-chowk', 'delhi-kashmere-gate'])
  assert.equal(featuredDelhi.otherCount, 1)

  const featuredMumbai = filterDemoSites({ rows: mumbaiRows, scope: 'featured' })
  assert.deepEqual(featuredMumbai.visibleRows.map(r => r.site.id), ['mumbai-andheri-east', 'mumbai-kurla'])
  assert.equal(featuredMumbai.otherCount, 2)

  const allMumbai = filterDemoSites({ rows: mumbaiRows, scope: 'all' })
  assert.equal(allMumbai.visibleRows.length, 4)
  assert.ok(allMumbai.visibleRows.some(r => r.site.id === 'mumbai-site-test-1'))
})

test('browser-local hide/restore preference hides only locally and restores cleanly without affecting All sites', () => {
  const store = new Map()
  const storage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: k => store.delete(k),
  }
  const rows = [
    { site: { id: 'delhi-chandni-chowk' } },
    { site: { id: 'delhi-kashmere-gate' } },
    { site: { id: 'delhi-sarita-vihar' } },
  ]

  const saved = saveBrowserHiddenSites(['delhi-chandni-chowk'], storage)
  assert.deepEqual(loadBrowserHiddenSites(storage), saved)

  const featuredHidden = filterDemoSites({ rows, scope: 'featured', hiddenIds: saved })
  assert.deepEqual(featuredHidden.visibleRows.map(r => r.site.id), ['delhi-kashmere-gate'])
  assert.equal(featuredHidden.hiddenCount, 1)

  const allView = filterDemoSites({ rows, scope: 'all', hiddenIds: saved })
  assert.equal(allView.visibleRows.length, 3)

  saveBrowserHiddenSites([], storage)
  assert.deepEqual(loadBrowserHiddenSites(storage), [])
})

test('mission history keeps active missions first, caps historical to 5 by default, and reveals all on toggle', () => {
  const missions = [
    { missionId: 'c1', state: 'CANCELLED', cancelledAt: '2026-12-18T10:00:00Z', progress: { total: 1, delivered: 0 } },
    { missionId: 'c2', state: 'CANCELLED', cancelledAt: '2026-12-18T12:00:00Z', progress: { total: 1, delivered: 0 } },
    { missionId: 'd1', state: 'APPROVED', approvedAt: '2026-12-19T01:00:00Z', progress: { total: 1, delivered: 1 } },
    { missionId: 'd2', state: 'APPROVED', approvedAt: '2026-12-19T02:00:00Z', progress: { total: 1, delivered: 1 } },
    { missionId: 'd3', state: 'APPROVED', approvedAt: '2026-12-19T03:00:00Z', progress: { total: 1, delivered: 1 } },
    { missionId: 'd4', state: 'APPROVED', approvedAt: '2026-12-19T04:00:00Z', progress: { total: 1, delivered: 1 } },
    { missionId: 'active-open', state: 'APPROVED', approvedAt: '2026-12-19T00:00:00Z', progress: { total: 1, delivered: 0 } },
    { missionId: 'active-draft', state: 'DRAFT', createdAt: '2026-12-18T23:00:00Z', progress: { total: 1, delivered: 0 } },
  ]

  const collapsed = splitMissionHistory(missions, { showAllHistory: false, recentLimit: 5 })
  assert.equal(collapsed.activeCount, 2)
  assert.equal(collapsed.totalHistoricalCount, 6)
  assert.equal(collapsed.hiddenHistoricalCount, 1)
  assert.deepEqual(
    collapsed.visibleMissions.map(m => m.missionId),
    ['active-draft', 'active-open', 'd4', 'd3', 'd2', 'd1', 'c2'],
  )

  const expanded = splitMissionHistory(missions, { showAllHistory: true, recentLimit: 5 })
  assert.equal(expanded.hiddenHistoricalCount, 0)
  assert.equal(expanded.visibleMissions.length, 8)
  assert.equal(expanded.visibleMissions.at(-1).missionId, 'c1')
})

test('custody timeline builds ordered steps from actual recorded timestamps and read-only profiles exist', () => {
  const timeline = buildCustodyTimeline(
    {
      state: 'DELIVERED',
      owner: 'vol-1',
      claimedAt: '2026-12-19T04:00:00Z',
      pickedUpAt: '2026-12-19T04:10:00Z',
      collectionMethod: 'QR_SCANNED',
      arrivedAt: '2026-12-19T04:20:00Z',
      arrival: { method: 'LOCATION_SUPPORTED' },
      deliveredAt: '2026-12-19T04:25:00Z',
    },
    'Andheri East Collection Point',
    'Andheri East, Mumbai',
    false,
  )
  assert.deepEqual(
    timeline.map(s => s.key),
    ['assigned', 'claimed', 'pickedUp', 'arrived', 'delivered'],
  )
  assert.ok(timeline[2].label.includes('Bag QR scanned'))
  assert.ok(timeline[3].label.includes('Location-supported arrival'))

  const appSource = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const pickupsSource = readFileSync(new URL('../src/Pickups.jsx', import.meta.url), 'utf8')
  assert.ok(appSource.includes('CoordinatorProfileModal') && appSource.includes('>My profile<'))
  assert.ok(pickupsSource.includes('Safety &amp; responsibility reminder') && pickupsSource.includes('Volunteer-reported handoff'))
})
