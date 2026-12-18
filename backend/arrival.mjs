import { randomBytes } from 'node:crypto'

const radians = degrees => degrees * Math.PI / 180
function validPoint(p) {
  return Number.isFinite(p?.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180
}

// Use the unrounded great-circle distance for the decision. The entire
// reported horizontal uncertainty radius must fit within the demo radius.
export function checkArrival(body, site, collectedAt, now = Date.now(), radius = 150) {
  if (body.method === 'MANUAL_REPORTED' && !Object.hasOwn(body, 'position')) {
    return { method: 'MANUAL_REPORTED' }
  }
  const p = body.position
  if (body.method !== 'LOCATION_SUPPORTED' || !validPoint(p) ||
      !Number.isFinite(p.accuracy) || p.accuracy <= 0 || p.accuracy > 100000 ||
      !Number.isFinite(p.timestamp) || p.timestamp < Math.max(now - 60000, collectedAt) ||
      p.timestamp > now + 5000) {
    return { error: 'Invalid or stale position. Request a fresh reading or report manually.' }
  }
  if (!validPoint(site) || !Number.isFinite(radius) || radius <= 0) {
    return { error: 'Destination coordinates unavailable. Report arrival manually.' }
  }
  const a = Math.sin(radians(p.latitude - site.latitude) / 2) ** 2 +
    Math.cos(radians(p.latitude)) * Math.cos(radians(site.latitude)) *
    Math.sin(radians(p.longitude - site.longitude) / 2) ** 2
  const distance = 12742000 * Math.asin(Math.sqrt(Math.min(1, a)))
  const metrics = { distance: Math.round(distance * 10) / 10, accuracy: p.accuracy, radius }
  if (distance + p.accuracy > radius) {
    return { ...metrics, error: 'Distance plus accuracy exceeds the arrival radius. Retry or report manually.' }
  }
  // No raw phone coordinates in storage. This random reference is display-only.
  return { ...metrics, method: 'LOCATION_SUPPORTED', measuredAt: p.timestamp,
    receipt: randomBytes(24).toString('base64url'), expiresAt: now + 300000 }
}

export function evidenceView(item, owner = false, now = Date.now()) {
  const result = { claimedAt: item.claimedAt?.S, collectionMethod: item.collectionMethod?.S }
  if (item.arrivalEvidence) {
    const { receipt, expiresAt, ...arrival } = JSON.parse(item.arrivalEvidence.S)
    result.arrival = arrival
    if (owner && receipt && expiresAt > now && item.state.S === 'PICKED_UP') {
      result.arrival = { ...arrival, receipt, expiresAt }
    }
  }
  return result
}
