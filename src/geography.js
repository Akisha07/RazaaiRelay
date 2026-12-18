// Canonical demonstration geography for the location-first relief flow:
// field observation -> relief request -> weather-informed assessment ->
// supply recommendation -> mission -> volunteer delivery.
//
// MIGRATION NOTE
// src/locations.js still drives the existing three-site planning demo
// (railway-station-area / hospital-area / construction-camp). plan.js, reports.js,
// missionContext.js and four test files depend on those exact IDs, so replacing
// that module would break working screens. This module is therefore additive.
// New work — relief requests and mission linkage — must use the identifiers
// exported here. The legacy module is retired once the planning demo migrates,
// at which point WEATHER_LOCATIONS in locations.js is replaced by
// CITY_WEATHER_LOCATIONS below and the Open-Meteo request simply gains Mumbai.

// Coordinates are honest about what they are: approximate locality centres taken
// from public geographic references, good to roughly a kilometre, never surveyed
// markers. Nothing here is a verified relief site or a real operator.
const PRECISION_METERS = 1000
const COORDINATE_SOURCE = {
  city: 'City-centre reference point from public geographic data; approximate to about 1 km, not a surveyed marker.',
  site: 'Approximate locality centre from public geographic data; approximate to about 1 km, not a surveyed marker.',
  hub: 'Fictional collection hub placed near a real industrial district; approximate to about 1 km; not a real facility, operator or NGO.',
}

const CITY_DATA = [
  ['delhi', 'Delhi', 'Delhi (NCT)', 'DL', 28.6139, 77.2090],
  ['mumbai', 'Mumbai', 'Maharashtra', 'MH', 19.0760, 72.8777],
]

// Relief destinations: where blankets are handed out. These are fictional demo
// sites that sit in real localities. They are not NGOs and carry no operator.
const RELIEF_SITE_DATA = [
  ['delhi-chandni-chowk', 'Chandni Chowk', 'delhi', 28.6562, 77.2387, 'Chandni Chowk - Night shelter cluster (fictional)'],
  ['delhi-kashmere-gate', 'Kashmere Gate', 'delhi', 28.6667, 77.2433, 'Kashmere Gate - Transit overpass camp (fictional)'],
  ['delhi-sarita-vihar', 'Sarita Vihar', 'delhi', 28.5100, 77.2900, 'Sarita Vihar - Outer corridor cluster (fictional)'],
  ['mumbai-andheri-east', 'Andheri East', 'mumbai', 19.1136, 72.8697, 'Andheri East - Station footbridge cluster (fictional)'],
  ['mumbai-kurla', 'Kurla', 'mumbai', 19.0726, 72.8845, 'Kurla - Terminus open-air site (fictional)'],
  ['mumbai-worli', 'Worli', 'mumbai', 19.0050, 72.8100, 'Worli - Seaface shelter cluster (fictional)'],
]

// Collection points: fictional hubs where blankets are gathered and issued.
// A different entity type from relief destinations, never the same record.
// Two per city, placed near real districts with fictional names.
const COLLECTION_POINT_DATA = [
  ['delhi-narela-collection-hub', 'Narela Collection Point', 'delhi', 28.8527, 77.0929, 'Demo Collection Point - Narela (fictional)'],
  ['delhi-okhla-collection-hub', 'Sarita Vihar Collection Point', 'delhi', 28.5350, 77.2750, 'Demo Collection Point - Sarita Vihar (fictional)'],
  ['mumbai-marol-collection-hub', 'Andheri East Collection Point', 'mumbai', 19.1096, 72.8790, 'Demo Collection Point - Andheri East (fictional)'],
  ['mumbai-wadala-collection-hub', 'Wadala Collection Point', 'mumbai', 19.0170, 72.8560, 'Demo Collection Point - Wadala (fictional)'],
]

export const PUBLIC_LISTING_REFERENCES = Object.freeze([
  Object.freeze({
    id: 'ref-delhi-dusib',
    cityId: 'delhi',
    city: 'Delhi',
    label: 'Delhi Urban Shelter Improvement Board (DUSIB) night shelter directory',
    statusNote: 'Public listing, not a participant',
    sourceUrl: 'https://delhishelterboard.in/main/',
  }),
  Object.freeze({
    id: 'ref-mumbai-bmc',
    cityId: 'mumbai',
    city: 'Mumbai',
    label: 'Brihanmumbai Municipal Corporation (BMC) public shelter notices',
    statusNote: 'Public listing, not a participant',
    sourceUrl: 'https://portal.mcgm.gov.in/',
  }),
])

function freezePlace(place) {
  return Object.freeze(place)
}

function roundTo2(value) {
  return Math.round(value * 100) / 100
}

function withCity(row, kind, source) {
  const [id, name, cityId, latitude, longitude, displayName] = row
  const city = CITIES.find((entry) => entry.id === cityId)
  return freezePlace({
    id,
    kind,
    name,
    area: name,
    displayName: displayName || `${name} (fictional)`,
    cityId,
    city: city.name,
    state: city.state,
    latitude,
    longitude,
    approxLatitude: roundTo2(latitude),
    approxLongitude: roundTo2(longitude),
    precisionMeters: PRECISION_METERS,
    coordinateSource: source,
    simulated: true,
  })
}

export const CITIES = Object.freeze(
  CITY_DATA.map(([id, name, state, stateCode, latitude, longitude]) =>
    freezePlace({
      id,
      kind: 'city',
      name,
      state,
      stateCode,
      cityId: id,
      latitude,
      longitude,
      precisionMeters: PRECISION_METERS,
      coordinateSource: COORDINATE_SOURCE.city,
      // A real city is a real place; only the relief sites and hubs are invented.
      simulated: false,
    }),
  ),
)

export const RELIEF_SITES = Object.freeze(
  RELIEF_SITE_DATA.map((row) => withCity(row, 'relief-site', COORDINATE_SOURCE.site)),
)

export const COLLECTION_POINTS = Object.freeze(
  COLLECTION_POINT_DATA.map((row) => withCity(row, 'collection-point', COORDINATE_SOURCE.hub)),
)

const PLACES = [...CITIES, ...RELIEF_SITES, ...COLLECTION_POINTS]
const PLACE_BY_ID = new Map(PLACES.map((place) => [place.id, place]))

export function getPlace(id) {
  return PLACE_BY_ID.get(id) ?? null
}

export function getCity(id) {
  const place = PLACE_BY_ID.get(id)
  return place && place.kind === 'city' ? place : null
}

export function getReliefSite(id) {
  const place = PLACE_BY_ID.get(id)
  return place && place.kind === 'relief-site' ? place : null
}

export function getCollectionPoint(id) {
  const place = PLACE_BY_ID.get(id)
  return place && place.kind === 'collection-point' ? place : null
}

export function placesInCity(cityId) {
  return PLACES.filter((place) => place.cityId === cityId)
}

export function reliefSitesInCity(cityId) {
  return RELIEF_SITES.filter((place) => place.cityId === cityId)
}

export function collectionPointsInCity(cityId) {
  return COLLECTION_POINTS.filter((place) => place.cityId === cityId)
}

// Weather association: every place in a city reads that single city forecast.
// Nearby sites deliberately share one forecast — no site ever gets its own
// invented temperature.
export const FORECAST_LINKS = Object.freeze(
  Object.fromEntries([...RELIEF_SITES, ...COLLECTION_POINTS].map((place) => [place.id, place.cityId])),
)

export function forecastIdFor(placeId) {
  return Object.hasOwn(FORECAST_LINKS, placeId) ? FORECAST_LINKS[placeId] : null
}

// Same shape as locations.js WEATHER_LOCATIONS, so these drop straight into
// buildWeatherUrl / fetchWeather / parseWeatherResponse without changes.
export const CITY_WEATHER_LOCATIONS = Object.freeze(
  CITIES.map(({ id, name, latitude, longitude }) => freezePlace({ id, name, latitude, longitude })),
)

// --- Proximity -------------------------------------------------------------
// Great-circle (haversine) kilometres only. This is never driving distance,
// route length or travel time: no road network, no routing API, no traffic.
// Use it to rank candidate collection points, then let the backend decide
// what stock is actually available.

export const DISTANCE_KIND = 'straight-line'
const EARTH_MEAN_RADIUS_KM = 6371.0088

function coordinate(value) {
  if (!value || typeof value !== 'object') return null
  const { latitude, longitude } = value
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) return null
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) return null
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return [latitude, longitude]
}

function toRadians(degrees) {
  return (degrees * Math.PI) / 180
}

// Deterministic: the same two coordinates always return the same number.
// Returns null for malformed or out-of-range coordinates rather than guessing.
export function straightLineKm(from, to) {
  const a = coordinate(from)
  const b = coordinate(to)
  if (!a || !b) return null
  const deltaLatitude = toRadians(b[0] - a[0])
  const deltaLongitude = toRadians(b[1] - a[1])
  const haversine =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(a[0])) * Math.cos(toRadians(b[0])) * Math.sin(deltaLongitude / 2) ** 2
  const centralAngle = 2 * Math.asin(Math.min(1, Math.sqrt(haversine)))
  const km = EARTH_MEAN_RADIUS_KM * centralAngle
  // Guard the floating-point tail so a point never reports a negative distance.
  return Number.isFinite(km) ? Math.max(0, km) : null
}

export function proximity(from, to) {
  const km = straightLineKm(from, to)
  if (km === null) return null
  const sameCity = Boolean(from?.cityId && to?.cityId && from.cityId === to.cityId)
  return {
    km,
    distanceKind: DISTANCE_KIND,
    sameCity,
    scope: sameCity ? 'same-city' : 'cross-city',
  }
}

// Ascending straight-line distance with a stable ID tie-break, so two runs over
// the same input always produce the same order. Rows with unusable coordinates
// are dropped instead of being ranked last.
export function rankByProximity(origin, candidates = []) {
  if (!coordinate(origin)) return []
  if (!Array.isArray(candidates)) return []
  return candidates
    .map((place) => {
      const result = proximity(origin, place)
      return result ? { place, ...result } : null
    })
    .filter(Boolean)
    .sort((a, b) => a.km - b.km || (a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0))
}
