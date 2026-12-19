import {
  COLLECTION_POINTS,
  collectionPointsInCity,
  getCity,
  getCollectionPoint,
  getReliefSite,
  rankByProximity,
  reliefSitesInCity,
} from './geography.js'
import { overnightMinimumForPlace } from './forecast.js'

export const HOUR_MS = 3600000
export const EXPOSURE_OPTIONS = Object.freeze(['Outdoors', 'Partially sheltered', 'Indoors'])
export const DEFAULT_FRESHNESS_THRESHOLDS = Object.freeze({ freshHours: 12, ageingHours: 24 })
export const REQUEST_STATUSES = Object.freeze([
  'Open',
  'Partly covered',
  'Covered',
  'In delivery',
  'Fulfilled',
  'Closed',
])

const EXPOSURE_RANK = Object.freeze({
  Outdoors: 3,
  'Partially sheltered': 2,
  Indoors: 1,
})

function deepClone(value) {
  return JSON.parse(JSON.stringify(value))
}

export function getFreshness(reportedAt, now, thresholds = DEFAULT_FRESHNESS_THRESHOLDS) {
  const freshLimit = Number.isFinite(thresholds?.freshHours) && thresholds.freshHours > 0 ? thresholds.freshHours : 12
  const ageingLimit = Number.isFinite(thresholds?.ageingHours) && thresholds.ageingHours >= freshLimit
    ? thresholds.ageingHours
    : Math.max(freshLimit, 24)
  if (!Number.isFinite(reportedAt) || !Number.isFinite(now)) {
    return { bucket: 'Stale', hoursAgo: null, label: 'timestamp unavailable' }
  }
  const diffMs = Math.max(0, now - reportedAt)
  const hoursAgo = Math.floor(diffMs / HOUR_MS)
  const bucket = hoursAgo < freshLimit ? 'Fresh' : hoursAgo <= ageingLimit ? 'Ageing' : 'Stale'
  const label = hoursAgo < 1 ? 'updated <1 h ago' : `updated ${hoursAgo} h ago`
  return { bucket, hoursAgo, label }
}

export function validateObservationDraft(draft) {
  const peopleLacking = Number(draft?.peopleLacking)
  if (!Number.isSafeInteger(peopleLacking) || peopleLacking < 0 || peopleLacking > 100000) {
    return 'Enter a whole number between 0 and 100,000 for people lacking blankets.'
  }
  if (!EXPOSURE_OPTIONS.includes(draft?.exposure)) {
    return 'Select shelter exposure (Outdoors, Partially sheltered, or Indoors).'
  }
  const bands = draft?.ageBands
  if (!bands || typeof bands !== 'object') {
    return 'Enter age-band counts or mark age breakdown unknown.'
  }
  if (!bands.unknown) {
    const keys = ['band0to5', 'band6to17', 'band18to59', 'band60plus', 'notRecorded']
    for (const key of keys) {
      const value = Number(bands[key])
      if (!Number.isSafeInteger(value) || value < 0) {
        return 'Each age band (0-5, 6-17, 18-59, 60+, Not recorded) must be a whole number of 0 or more.'
      }
    }
    const sum = keys.reduce((total, key) => total + Number(bands[key]), 0)
    if (sum !== peopleLacking) {
      return `Age-band counts sum to ${sum}, which must equal ${peopleLacking} people counted (or mark breakdown unknown).`
    }
  }
  return null
}

export function createInitialDemoState(now = Date.now()) {
  const hrs = count => now - count * HOUR_MS
  return {
    thresholds: { ...DEFAULT_FRESHNESS_THRESHOLDS },
    manualOrder: {},
    observations: [
      // Delhi: Chandni Chowk (Verified + Fresh, Outdoors, 40 lacking)
      {
        id: 'obs-delhi-cc-2',
        siteId: 'delhi-chandni-chowk',
        reportedBy: 'Asha (Field worker)',
        reportedAt: hrs(3),
        peopleLacking: 40,
        exposure: 'Outdoors',
        ageBands: { band0to5: 5, band6to17: 7, band18to59: 18, band60plus: 10, notRecorded: 0, unknown: false },
        notes: 'Family cluster along north boundary pavement; heavy overnight chill.',
        verification: 'Verified',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(2),
      },
      {
        id: 'obs-delhi-cc-1',
        siteId: 'delhi-chandni-chowk',
        reportedBy: 'Vikram (Volunteer)',
        reportedAt: hrs(28),
        peopleLacking: 30,
        exposure: 'Outdoors',
        ageBands: { band0to5: 4, band6to17: 5, band18to59: 13, band60plus: 8, notRecorded: 0, unknown: false },
        notes: 'Earlier evening headcount before new arrivals.',
        verification: 'Superseded',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(27),
      },

      // Delhi: Kashmere Gate (Verified + Ageing 16h, Partially sheltered, field count dropped from 40 -> 32)
      {
        id: 'obs-delhi-kg-2',
        siteId: 'delhi-kashmere-gate',
        reportedBy: 'Meera (Field worker)',
        reportedAt: hrs(16),
        peopleLacking: 32,
        exposure: 'Partially sheltered',
        ageBands: { band0to5: 3, band6to17: 4, band18to59: 17, band60plus: 6, notRecorded: 2, unknown: false },
        notes: 'Eight people moved to temporary transit awning; 32 still need winter blankets.',
        verification: 'Verified',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(15),
      },
      {
        id: 'obs-delhi-kg-1',
        siteId: 'delhi-kashmere-gate',
        reportedBy: 'Meera (Field worker)',
        reportedAt: hrs(38),
        peopleLacking: 40,
        exposure: 'Partially sheltered',
        ageBands: { band0to5: 0, band6to17: 0, band18to59: 0, band60plus: 0, notRecorded: 0, unknown: true },
        notes: 'Initial count under overpass concourse.',
        verification: 'Superseded',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(36),
      },

      // Delhi: Sarita Vihar (Unverified + Stale 29h, Outdoors, 26 lacking)
      {
        id: 'obs-delhi-sv-1',
        siteId: 'delhi-sarita-vihar',
        reportedBy: 'Karan (Field volunteer)',
        reportedAt: hrs(29),
        peopleLacking: 26,
        exposure: 'Outdoors',
        ageBands: { band0to5: 4, band6to17: 6, band18to59: 11, band60plus: 5, notRecorded: 0, unknown: false },
        notes: 'Needs fresh night count and coordinator verification.',
        verification: 'Unverified',
        verifiedBy: null,
        verifiedAt: null,
      },

      // Mumbai: Kurla (Verified + Fresh 4h, Outdoors, 30 lacking)
      {
        id: 'obs-mumbai-ku-1',
        siteId: 'mumbai-kurla',
        reportedBy: 'Neha (Field worker)',
        reportedAt: hrs(4),
        peopleLacking: 30,
        exposure: 'Outdoors',
        ageBands: { band0to5: 2, band6to17: 5, band18to59: 17, band60plus: 6, notRecorded: 0, unknown: false },
        notes: 'Open pavement beside east terminus approach.',
        verification: 'Verified',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(3),
      },

      // Mumbai: Andheri East (Verified + Fresh 7h, Partially sheltered, 24 lacking)
      {
        id: 'obs-mumbai-ae-1',
        siteId: 'mumbai-andheri-east',
        reportedBy: 'Imran (Field worker)',
        reportedAt: hrs(7),
        peopleLacking: 24,
        exposure: 'Partially sheltered',
        ageBands: { band0to5: 2, band6to17: 3, band18to59: 14, band60plus: 5, notRecorded: 0, unknown: false },
        notes: 'Under footbridge walkway.',
        verification: 'Verified',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(6),
      },

      // Mumbai: Worli (Verified + Stale 32h, Indoors, 14 lacking)
      {
        id: 'obs-mumbai-wo-1',
        siteId: 'mumbai-worli',
        reportedBy: 'Sonia (Field worker)',
        reportedAt: hrs(32),
        peopleLacking: 14,
        exposure: 'Indoors',
        ageBands: { band0to5: 1, band6to17: 2, band18to59: 8, band60plus: 3, notRecorded: 0, unknown: false },
        notes: 'Indoor shelter overflow hall; blanket audit is older than 24h.',
        verification: 'Verified',
        verifiedBy: 'Rohan (Coordinator)',
        verifiedAt: hrs(31),
      },
    ],

    requests: [
      {
        id: 'req-delhi-cc',
        siteId: 'delhi-chandni-chowk',
        needed: 40,
        deliverBy: 'Tonight, 22:00 IST',
        status: 'Open',
        updatedAt: hrs(2),
        keepNote: null,
      },
      {
        id: 'req-delhi-kg',
        siteId: 'delhi-kashmere-gate',
        needed: 40,
        deliverBy: 'Tomorrow, 07:00 IST',
        status: 'Partly covered',
        updatedAt: hrs(18),
        keepNote: null,
      },
      {
        id: 'req-mumbai-ku',
        siteId: 'mumbai-kurla',
        needed: 30,
        deliverBy: 'Tonight, 23:00 IST',
        status: 'In delivery',
        updatedAt: hrs(4),
        keepNote: null,
      },
      {
        id: 'req-mumbai-ae',
        siteId: 'mumbai-andheri-east',
        needed: 24,
        deliverBy: 'Tomorrow, 08:00 IST',
        status: 'Partly covered',
        updatedAt: hrs(6),
        keepNote: null,
      },
      {
        id: 'req-mumbai-wo',
        siteId: 'mumbai-worli',
        needed: 14,
        deliverBy: 'Tomorrow, 10:00 IST',
        status: 'Open',
        updatedAt: hrs(31),
        keepNote: null,
      },
    ],

    // Free stock lots held cleanly by fictional city collection point
    stockLots: [
      { id: 'lot-dl-sv-1', pointId: 'delhi-okhla-collection-hub', cityId: 'delhi', blankets: 12, note: 'Winter woollen bundle lot A', receivedAt: hrs(20) },
      { id: 'lot-dl-nr-1', pointId: 'delhi-narela-collection-hub', cityId: 'delhi', blankets: 6, note: 'Thermal fleece lot B', receivedAt: hrs(18) },
      { id: 'lot-mh-wd-1', pointId: 'mumbai-wadala-collection-hub', cityId: 'mumbai', blankets: 10, note: 'Lightweight blanket lot C', receivedAt: hrs(14) },
      { id: 'lot-mh-mr-1', pointId: 'mumbai-marol-collection-hub', cityId: 'mumbai', blankets: 8, note: 'Emergency stock lot D', receivedAt: hrs(12) },
    ],

    missions: [
      {
        id: 'mis-dl-kg-1',
        cityId: 'delhi',
        siteId: 'delhi-kashmere-gate',
        pointId: 'delhi-okhla-collection-hub',
        status: 'Approved',
        blankets: 12,
        deliverBy: 'Tomorrow, 07:00 IST',
        createdAt: hrs(12),
        approvedAt: hrs(11),
      },
      {
        id: 'mis-mh-ku-1',
        cityId: 'mumbai',
        siteId: 'mumbai-kurla',
        pointId: 'mumbai-wadala-collection-hub',
        status: 'In progress',
        blankets: 18,
        deliverBy: 'Tonight, 23:00 IST',
        createdAt: hrs(6),
        approvedAt: hrs(5),
      },
      {
        id: 'mis-mh-ae-1',
        cityId: 'mumbai',
        siteId: 'mumbai-andheri-east',
        pointId: 'mumbai-marol-collection-hub',
        status: 'Draft',
        blankets: 8,
        deliverBy: 'Tomorrow, 08:00 IST',
        createdAt: hrs(2),
        approvedAt: null,
      },
    ],

    // Pickups strictly track individual bag custody states; sum across free lots + pickups === total received
    pickups: [
      {
        id: 'pk-dl-kg-1',
        missionId: 'mis-dl-kg-1',
        cityId: 'delhi',
        pointId: 'delhi-okhla-collection-hub',
        siteId: 'delhi-kashmere-gate',
        blankets: 6,
        status: 'Unclaimed',
        volunteerName: null,
        claimedAt: null,
        collectedAt: null,
        deliveredAt: null,
      },
      {
        id: 'pk-dl-kg-2',
        missionId: 'mis-dl-kg-1',
        cityId: 'delhi',
        pointId: 'delhi-okhla-collection-hub',
        siteId: 'delhi-kashmere-gate',
        blankets: 6,
        status: 'Claimed',
        volunteerName: 'Priya (Volunteer)',
        claimedAt: hrs(3),
        collectedAt: null,
        deliveredAt: null,
      },
      {
        id: 'pk-mh-ku-1',
        missionId: 'mis-mh-ku-1',
        cityId: 'mumbai',
        pointId: 'mumbai-wadala-collection-hub',
        siteId: 'mumbai-kurla',
        blankets: 10,
        status: 'Collected',
        volunteerName: 'Arjun (Volunteer)',
        claimedAt: hrs(4),
        collectedAt: hrs(2),
        deliveredAt: null,
      },
      {
        id: 'pk-mh-ku-2',
        missionId: 'mis-mh-ku-1',
        cityId: 'mumbai',
        pointId: 'mumbai-wadala-collection-hub',
        siteId: 'mumbai-kurla',
        blankets: 8,
        status: 'Volunteer-reported handoff',
        volunteerName: 'Fatima (Volunteer)',
        claimedAt: hrs(5),
        collectedAt: hrs(4),
        deliveredAt: hrs(1),
        receiverName: 'Shelter Warden (Kurla)',
      },
      {
        id: 'pk-mh-ae-1',
        missionId: 'mis-mh-ae-1',
        cityId: 'mumbai',
        pointId: 'mumbai-marol-collection-hub',
        siteId: 'mumbai-andheri-east',
        blankets: 8,
        status: 'Unclaimed',
        volunteerName: null,
        claimedAt: null,
        collectedAt: null,
        deliveredAt: null,
      },
    ],

    events: [
      { id: 'ev-1', siteId: 'delhi-chandni-chowk', at: hrs(2), actor: 'Rohan (Coordinator)', text: 'Verified evening report of 40 people outdoors.' },
      { id: 'ev-2', siteId: 'delhi-chandni-chowk', at: hrs(3), actor: 'Asha (Field worker)', text: 'Submitted newer headcount observation: 40 people lacking blankets.' },
      { id: 'ev-3', siteId: 'delhi-kashmere-gate', at: hrs(15), actor: 'Rohan (Coordinator)', text: 'Verified updated field observation: 32 people lacking blankets (down from 40).' },
      { id: 'ev-4', siteId: 'delhi-kashmere-gate', at: hrs(11), actor: 'Rohan (Coordinator)', text: 'Approved mission for 12 blankets from Demo Collection Point - Sarita Vihar.' },
      { id: 'ev-5', siteId: 'delhi-sarita-vihar', at: hrs(29), actor: 'Karan (Field volunteer)', text: 'Submitted unverified initial observation: 26 people outdoors.' },
      { id: 'ev-6', siteId: 'mumbai-kurla', at: hrs(1), actor: 'Fatima (Volunteer)', text: 'Volunteer-reported handoff of 8 blankets at Kurla site.' },
      { id: 'ev-7', siteId: 'mumbai-kurla', at: hrs(2), actor: 'Arjun (Volunteer)', text: 'Collected 10-blanket bag at Demo Collection Point - Wadala.' },
    ],
  }
}

export function latestObservationForSite(observations, siteId) {
  const list = observations.filter(obs => obs.siteId === siteId).sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0) || b.reportedAt - a.reportedAt)
  return list[0] ?? null
}

export function observationHistoryForSite(observations, siteId) {
  return observations.filter(obs => obs.siteId === siteId).sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0) || b.reportedAt - a.reportedAt)
}

export function requestForSite(requests, siteId) {
  return requests.find(req => req.siteId === siteId) ?? null
}

export function freeByPointMap(stockLots) {
  const counts = new Map()
  for (const point of COLLECTION_POINTS) counts.set(point.id, 0)
  for (const lot of stockLots) {
    counts.set(lot.pointId, (counts.get(lot.pointId) ?? 0) + lot.blankets)
  }
  return counts
}

export function cityFreeStockTotal(stockLots, cityId) {
  return stockLots.filter(lot => lot.cityId === cityId).reduce((sum, lot) => sum + lot.blankets, 0)
}

export function suppliesForSite(siteId, stockLots) {
  const site = getReliefSite(siteId)
  if (!site) return []
  const byPoint = freeByPointMap(stockLots)
  const sameCityPoints = collectionPointsInCity(site.cityId).filter(point => (byPoint.get(point.id) ?? 0) > 0)
  const ranked = rankByProximity(site, sameCityPoints)
  return ranked.map((entry, index) => ({
    point: entry.place,
    freeCount: byPoint.get(entry.place.id) ?? 0,
    kmApprox: entry.km,
    isClosest: index === 0,
    reason: index === 0
      ? `Closest ${site.city} collection point with ${byPoint.get(entry.place.id)} free blankets`
      : `In-city reserve with ${byPoint.get(entry.place.id)} free blankets`,
  }))
}

export function exactMatchOptionsForSite(needRemaining, stockLots, siteId) {
  if (!Number.isSafeInteger(needRemaining) || needRemaining <= 0) return { exact: [], overage: [] }
  const options = suppliesForSite(siteId, stockLots)
  const exact = []
  const overage = []
  for (const entry of options) {
    if (entry.freeCount === needRemaining) {
      exact.push({ points: [entry], total: entry.freeCount, excess: 0 })
    } else if (entry.freeCount > needRemaining) {
      overage.push({ points: [entry], total: needRemaining, availableAtPoint: entry.freeCount, excess: 0 })
    }
  }
  if (options.length >= 2) {
    const combined = options[0].freeCount + options[1].freeCount
    if (combined === needRemaining) {
      exact.push({ points: [options[0], options[1]], total: combined, excess: 0 })
    }
  }
  return { exact, overage }
}

export function rankSitesForCity(state, cityId, forecasts = [], now = Date.now(), extraSites = []) {
  const citySites = reliefSitesInCity(cityId, extraSites)
  const freeInCity = cityFreeStockTotal(state.stockLots, cityId)

  const rows = citySites.map(site => {
    const forecastLow = overnightMinimumForPlace(site.id, forecasts, { on: now, extraPlaces: extraSites })?.minimum ?? null
    const latestObs = latestObservationForSite(state.observations, site.id)
    const freshness = latestObs ? getFreshness(latestObs.reportedAt, now, state.thresholds) : null
    const request = requestForSite(state.requests, site.id)
    const needCount = request && request.status !== 'Closed' ? request.needed : 0
    const couldCover = Math.min(needCount, freeInCity)
    const unmet = Math.max(0, needCount - couldCover)
    const verifiedFresh = Boolean(latestObs && !latestObs.beforeHandoff && latestObs.verification === 'Verified' && freshness?.bucket === 'Fresh')
    const exposureScore = latestObs ? (EXPOSURE_RANK[latestObs.exposure] ?? 0) : 0
    const peopleCount = latestObs?.peopleLacking ?? 0

    const reasons = []
    reasons.push(verifiedFresh ? 'Verified & fresh report' : `${latestObs?.verification ?? 'No report'} · ${freshness?.bucket ?? 'No age'}`)
    reasons.push(`${latestObs?.exposure ?? 'Unknown shelter'} exposure`)
    reasons.push(`${peopleCount} people lacking blankets`)
    if (forecastLow !== null) reasons.push(`Overnight low ${forecastLow.toFixed(1)} °C`)

    return {
      site,
      city: getCity(cityId),
      latestObs,
      freshness,
      request,
      needCount,
      couldCover,
      unmet,
      forecastLow,
      verifiedFresh,
      exposureScore,
      peopleCount,
      reasons,
      sortKey: [
        verifiedFresh ? 1 : 0,
        exposureScore,
        peopleCount,
        forecastLow !== null ? -forecastLow : -999,
      ],
    }
  })

  rows.sort((a, b) => {
    for (let i = 0; i < a.sortKey.length; i += 1) {
      if (a.sortKey[i] !== b.sortKey[i]) return b.sortKey[i] - a.sortKey[i]
    }
    return a.site.name.localeCompare(b.site.name)
  })

  const forecastLow = rows.length && rows.every(r => r.forecastLow === rows[0].forecastLow) ? rows[0].forecastLow : null
  const customIds = state.manualOrder?.[cityId]
  if (Array.isArray(customIds) && customIds.length === rows.length) {
    const byId = new Map(rows.map(row => [row.site.id, row]))
    const ordered = customIds.map(id => byId.get(id)).filter(Boolean)
    if (ordered.length === rows.length) {
      return { rows: ordered, isManualOrder: true, forecastLow }
    }
  }
  return { rows, isManualOrder: false, forecastLow }
}

export function moveSiteRank(state, cityId, siteId, delta, forecasts = [], now = Date.now()) {
  const { rows } = rankSitesForCity(state, cityId, forecasts, now)
  const ids = rows.map(r => r.site.id)
  const idx = ids.indexOf(siteId)
  const target = idx + delta
  if (idx < 0 || target < 0 || target >= ids.length) return state
  const nextIds = [...ids]
  ;[nextIds[idx], nextIds[target]] = [nextIds[target], nextIds[idx]]
  return {
    ...state,
    manualOrder: { ...state.manualOrder, [cityId]: nextIds },
  }
}

const DEMO_RESERVED_STATUSES = ['Unclaimed', 'Released', 'Claimed']
const DEMO_COLLECTED_STATUSES = ['Collected', 'Arrived']
const DEMO_DELIVERED_STATUSES = ['Delivered', 'Volunteer-reported handoff', 'Receipt confirmed'] // Accept the legacy offline status.

/**
 * Computes mutually exclusive demo stock counts for a single collection point without double counting.
 * Claimed-but-uncollected pickups stay Reserved; only Collected/Arrived enter With volunteers.
 */
export function demoPointLedgerCounts(state, pointId) {
  const missionById = new Map((state.missions || []).map(m => [m.id, m]))
  const pointPickups = (state.pickups || []).filter(pk => pk.pointId === pointId)
  const free = (state.stockLots || []).filter(lot => lot.pointId === pointId).reduce((sum, lot) => sum + lot.blankets, 0)
  const reservedPickups = pointPickups.filter(pk => {
    const mission = missionById.get(pk.missionId)
    return DEMO_RESERVED_STATUSES.includes(pk.status) && mission && mission.status !== 'Cancelled'
  })
  const withVolunteerPickups = pointPickups.filter(pk => DEMO_COLLECTED_STATUSES.includes(pk.status))
  const deliveredPickups = pointPickups.filter(pk => DEMO_DELIVERED_STATUSES.includes(pk.status))
  const sum = list => list.reduce((total, pk) => total + pk.blankets, 0)
  const reserved = sum(reservedPickups)
  const withVolunteers = sum(withVolunteerPickups)
  const delivered = sum(deliveredPickups)
  return {
    free,
    reserved,
    withVolunteers,
    delivered,
    total: free + reserved + withVolunteers + delivered,
    reservedPickups,
    withVolunteerPickups,
    deliveredPickups,
  }
}

export function computeStockLedger(state, cityId = 'all') {
  const points = COLLECTION_POINTS.filter(p => cityId === 'all' || p.cityId === cityId)
  const freeLots = (state.stockLots || []).filter(item => cityId === 'all' || item.cityId === cityId)
  const pointEntries = points.map(point => ({
    point,
    lots: freeLots.filter(lot => lot.pointId === point.id),
    ...demoPointLedgerCounts(state, point.id),
  }))

  const freeRecords = pointEntries.map(entry => ({ point: entry.point, blankets: entry.free, lots: entry.lots }))
  const reservedRecords = pointEntries.flatMap(entry => entry.reservedPickups)
  const withVolunteerRecords = pointEntries.flatMap(entry => entry.withVolunteerPickups)
  const deliveredRecords = pointEntries.flatMap(entry => entry.deliveredPickups)

  const free = freeRecords.reduce((sum, r) => sum + r.blankets, 0)
  const reserved = reservedRecords.reduce((sum, r) => sum + r.blankets, 0)
  const withVolunteers = withVolunteerRecords.reduce((sum, r) => sum + r.blankets, 0)
  const delivered = deliveredRecords.reduce((sum, r) => sum + r.blankets, 0)

  return {
    free,
    reserved,
    withVolunteers,
    delivered,
    totalReceived: free + reserved + withVolunteers + delivered,
    details: {
      free: freeRecords,
      reserved: reservedRecords,
      withVolunteers: withVolunteerRecords,
      delivered: deliveredRecords,
    },
  }
}

export function submitObservationSnapshot(state, siteId, draft, actorName, now = Date.now()) {
  const error = validateObservationDraft(draft)
  if (error) throw new Error(error)
  const next = deepClone(state)
  for (const obs of next.observations) {
    if (obs.siteId === siteId && obs.verification !== 'Superseded') {
      obs.verification = 'Superseded'
    }
  }
  const snapshot = {
    id: `obs-${siteId}-${now}`,
    siteId,
    reportedBy: actorName || 'Coordinator',
    reportedAt: now,
    peopleLacking: Number(draft.peopleLacking),
    exposure: draft.exposure,
    ageBands: draft.ageBands.unknown
      ? { band0to5: 0, band6to17: 0, band18to59: 0, band60plus: 0, notRecorded: 0, unknown: true }
      : {
          band0to5: Number(draft.ageBands.band0to5),
          band6to17: Number(draft.ageBands.band6to17),
          band18to59: Number(draft.ageBands.band18to59),
          band60plus: Number(draft.ageBands.band60plus),
          notRecorded: Number(draft.ageBands.notRecorded),
          unknown: false,
        },
    notes: String(draft.notes || '').trim() || 'Field update recorded.',
    verification: 'Unverified',
    verifiedBy: null,
    verifiedAt: null,
  }
  next.observations.unshift(snapshot)
  next.events.unshift({
    id: `ev-${now}`,
    siteId,
    at: now,
    actor: snapshot.reportedBy,
    text: `Submitted newer observation: ${snapshot.peopleLacking} people lacking blankets (${snapshot.exposure}).`,
  })
  return next
}

export function verifyObservationSnapshot(state, siteId, observationId, actorName, now = Date.now()) {
  const next = deepClone(state)
  const target = next.observations.find(obs => obs.id === observationId && obs.siteId === siteId)
  if (!target || target.verification === 'Superseded') return state
  target.verification = 'Verified'
  target.verifiedBy = actorName || 'Coordinator'
  target.verifiedAt = now
  next.events.unshift({
    id: `ev-${now}`,
    siteId,
    at: now,
    actor: target.verifiedBy,
    text: `Verified observation of ${target.peopleLacking} people lacking blankets.`,
  })
  return next
}

export function upsertSiteRequest(state, siteId, { needed, deliverBy, note, status = 'Open' }, actorName, now = Date.now()) {
  const qty = Number(needed)
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100000) {
    throw new Error('Request must be a whole number between 1 and 100,000 blankets.')
  }
  const next = deepClone(state)
  const existing = next.requests.find(req => req.siteId === siteId)
  if (existing) {
    existing.needed = qty
    if (deliverBy) existing.deliverBy = deliverBy
    if (note !== undefined) existing.keepNote = note
    if (status) existing.status = status
    existing.updatedAt = now
  } else {
    next.requests.push({
      id: `req-${siteId}-${now}`,
      siteId,
      needed: qty,
      deliverBy: deliverBy || 'Tonight, 22:00 IST',
      status,
      updatedAt: now,
      keepNote: null,
    })
  }
  next.events.unshift({
    id: `ev-${now}`,
    siteId,
    at: now,
    actor: actorName || 'Coordinator',
    text: note
      ? `Kept request at ${qty} blankets (${note}).`
      : `Updated site request to ${qty} blankets${deliverBy ? ` (deliver by ${deliverBy})` : ''}.`,
  })
  return next
}

export function closeSiteRequest(state, siteId, actorName, now = Date.now()) {
  const next = deepClone(state)
  const existing = next.requests.find(req => req.siteId === siteId)
  if (!existing) return state
  existing.status = 'Closed'
  existing.updatedAt = now
  next.events.unshift({
    id: `ev-${now}`,
    siteId,
    at: now,
    actor: actorName || 'Coordinator',
    text: 'Closed relief request at this site.',
  })
  return next
}

export function receiveStockLot(state, { pointId, blankets, note }, actorName, now = Date.now()) {
  const point = getCollectionPoint(pointId)
  const qty = Number(blankets)
  if (!point) throw new Error('Select a collection point.')
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100000) {
    throw new Error('Received blankets must be a whole number between 1 and 100,000.')
  }
  const next = deepClone(state)
  next.stockLots.unshift({
    id: `lot-${pointId}-${now}`,
    pointId: point.id,
    cityId: point.cityId,
    blankets: qty,
    note: String(note || '').trim() || 'Incoming stock receipt',
    receivedAt: now,
  })
  next.events.unshift({
    id: `ev-${now}`,
    siteId: reliefSitesInCity(point.cityId)[0]?.id ?? null,
    at: now,
    actor: actorName || 'Coordinator',
    text: `Received ${qty} free blankets into ${point.displayName}.`,
  })
  return next
}
