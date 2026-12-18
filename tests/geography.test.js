import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CITIES,
  CITY_WEATHER_LOCATIONS,
  COLLECTION_POINTS,
  DISTANCE_KIND,
  FORECAST_LINKS,
  RELIEF_SITES,
  collectionPointsInCity,
  forecastIdFor,
  getCity,
  getCollectionPoint,
  getPlace,
  getReliefSite,
  placesInCity,
  proximity,
  rankByProximity,
  reliefSitesInCity,
  straightLineKm,
} from '../src/geography.js'
import { buildWeatherUrl } from '../src/weather.js'

test('six relief sites carry unique stable IDs', () => {
  assert.equal(RELIEF_SITES.length, 6)
  const ids = RELIEF_SITES.map((site) => site.id)
  assert.equal(new Set(ids).size, 6)
  for (const id of ids) {
    assert.match(id, /^(delhi|mumbai)-[a-z0-9]+(-[a-z0-9]+)*$/)
    assert.equal(getPlace(id).id, id)
    assert.equal(getReliefSite(id).id, id)
  }
  assert.deepEqual([...ids].sort(), [
    'delhi-chandni-chowk',
    'delhi-kashmere-gate',
    'delhi-sarita-vihar',
    'mumbai-andheri-east',
    'mumbai-kurla',
    'mumbai-worli',
  ])
})

test('relief sites carry the correct city and state/NCT association', () => {
  assert.deepEqual(reliefSitesInCity('delhi').map((site) => site.name), [
    'Chandni Chowk',
    'Kashmere Gate',
    'Sarita Vihar',
  ])
  assert.deepEqual(reliefSitesInCity('mumbai').map((site) => site.name), [
    'Andheri East',
    'Kurla',
    'Worli',
  ])

  for (const site of [...reliefSitesInCity('delhi'), ...reliefSitesInCity('mumbai')]) {
    const city = getCity(site.cityId)
    assert.equal(site.city, city.name)
    assert.equal(site.state, city.state)
    assert.equal(getPlace(site.id).kind, 'relief-site')
    assert.equal(getCollectionPoint(site.id), null)
  }

  assert.equal(CITIES.length, 2)
  assert.equal(getCity('delhi').state, 'Delhi (NCT)')
  assert.equal(getCity('delhi').stateCode, 'DL')
  assert.equal(getCity('mumbai').state, 'Maharashtra')
  assert.equal(getCity('mumbai').stateCode, 'MH')
  assert.equal(getCity('delhi').cityId, 'delhi')
  assert.equal(getCity('jaipur'), null)
})

test('collection points are a separate entity type from relief destinations', () => {
  assert.equal(COLLECTION_POINTS.length, 4)
  assert.ok(RELIEF_SITES.every((site) => site.kind === 'relief-site'))
  assert.ok(COLLECTION_POINTS.every((point) => point.kind === 'collection-point'))
  assert.ok(CITIES.every((city) => city.kind === 'city'))

  const siteIds = new Set(RELIEF_SITES.map((site) => site.id))
  const pointIds = new Set(COLLECTION_POINTS.map((point) => point.id))
  assert.equal([...siteIds].filter((id) => pointIds.has(id)).length, 0)
  assert.equal([...pointIds].filter((id) => siteIds.has(id)).length, 0)
  for (const id of siteIds) assert.equal(getCollectionPoint(id), null)
  for (const id of pointIds) assert.equal(getReliefSite(id), null)

  for (const cityId of ['delhi', 'mumbai']) {
    assert.equal(collectionPointsInCity(cityId).length, 2)
    // One city + three relief sites + two collection points.
    assert.equal(placesInCity(cityId).length, 6)
  }
})

test('fictional sites and hubs are marked simulated while real cities are not', () => {
  assert.ok(RELIEF_SITES.every((site) => site.simulated === true))
  assert.ok(COLLECTION_POINTS.every((point) => point.simulated === true))
  assert.ok(CITIES.every((city) => city.simulated === false))
})

test('every place states its coordinate precision and honest source', () => {
  for (const place of [...CITIES, ...RELIEF_SITES, ...COLLECTION_POINTS]) {
    assert.equal(place.precisionMeters, 1000)
    assert.match(place.coordinateSource, /approximate to about 1 km/i)
    assert.match(place.coordinateSource, /not a surveyed marker|not a real facility/i)
    assert.ok(Number.isFinite(place.latitude) && Math.abs(place.latitude) <= 90, place.id)
    assert.ok(Number.isFinite(place.longitude) && Math.abs(place.longitude) <= 180, place.id)
  }
})

test('no relief site or collection point is presented as a real organisation', () => {
  const looksLikeOrganisation = /(foundation|trust|society|charity|ngo|organisation|organization|donor)/i
  for (const place of [...RELIEF_SITES, ...COLLECTION_POINTS]) {
    assert.ok(!looksLikeOrganisation.test(place.name), `${place.name} reads as an organisation`)
    assert.equal(Object.hasOwn(place, 'operator'), false)
    assert.equal(Object.hasOwn(place, 'ngo'), false)
    assert.equal(Object.hasOwn(place, 'partner'), false)
  }
})

test('every place in a city shares one city-level forecast association', () => {
  assert.equal(Object.keys(FORECAST_LINKS).length, 10)
  assert.deepEqual([...new Set(reliefSitesInCity('delhi').map((site) => forecastIdFor(site.id)))], ['delhi'])
  assert.deepEqual([...new Set(reliefSitesInCity('mumbai').map((site) => forecastIdFor(site.id)))], ['mumbai'])
  assert.deepEqual(
    [...new Set(collectionPointsInCity('delhi').map((point) => forecastIdFor(point.id)))],
    ['delhi'],
  )
  assert.deepEqual(
    [...new Set(collectionPointsInCity('mumbai').map((point) => forecastIdFor(point.id)))],
    ['mumbai'],
  )
  assert.ok(Object.values(FORECAST_LINKS).every((id) => getCity(id)))
  assert.equal(forecastIdFor('unknown-place'), null)
  assert.equal(forecastIdFor('railway-station-area'), null)
})

test('city weather locations plug into the existing Open-Meteo request unchanged', () => {
  const url = new URL(buildWeatherUrl(CITY_WEATHER_LOCATIONS))
  assert.deepEqual(CITY_WEATHER_LOCATIONS.map((city) => city.id), ['delhi', 'mumbai'])
  assert.deepEqual(CITY_WEATHER_LOCATIONS.map((city) => city.name), ['Delhi', 'Mumbai'])
  assert.equal(url.searchParams.get('latitude'), '28.6139,19.076')
  assert.equal(url.searchParams.get('longitude'), '77.209,72.8777')
  assert.equal(url.searchParams.get('timezone'), 'Asia/Kolkata')
  assert.equal(url.searchParams.get('hourly'), 'temperature_2m,apparent_temperature')
  assert.equal(url.searchParams.get('daily'), 'temperature_2m_min')
})

test('straight-line distance is deterministic haversine kilometres', () => {
  const [delhi, mumbai] = CITIES
  const [chandni, kashmere, sarita] = RELIEF_SITES

  assert.ok(Math.abs(straightLineKm(delhi, mumbai) - 1148.096) < 0.01)
  assert.ok(Math.abs(straightLineKm(chandni, kashmere) - 1.251) < 0.01)
  assert.equal(straightLineKm(chandni, chandni), 0)
  assert.equal(straightLineKm(delhi, mumbai), straightLineKm(mumbai, delhi))
  assert.equal(straightLineKm(sarita, mumbai), straightLineKm(sarita, mumbai))

  assert.equal(straightLineKm(null, delhi), null)
  assert.equal(straightLineKm(delhi, undefined), null)
  assert.equal(straightLineKm({ latitude: 'north', longitude: 1 }, delhi), null)
  assert.equal(straightLineKm({ latitude: 999, longitude: 0 }, delhi), null)
  assert.equal(straightLineKm({ latitude: 28.6, longitude: 500 }, delhi), null)
})

test('proximity separates same-city from cross-city without claiming road travel', () => {
  const [chandni, , sarita] = RELIEF_SITES
  const [narela, , marol] = COLLECTION_POINTS

  const same = proximity(chandni, sarita)
  assert.equal(same.scope, 'same-city')
  assert.equal(same.sameCity, true)
  assert.equal(same.distanceKind, DISTANCE_KIND)

  const cross = proximity(sarita, marol)
  assert.equal(cross.scope, 'cross-city')
  assert.equal(cross.sameCity, false)
  assert.equal(cross.distanceKind, DISTANCE_KIND)

  for (const row of [same, cross]) {
    assert.doesNotMatch(JSON.stringify(row), /driving|road|route|travel|traffic|minutes|hours/i)
  }
  assert.equal(proximity(null, chandni), null)
  assert.equal(proximity(chandni, narela).km, straightLineKm(chandni, narela))
})

test('collection points rank by ascending straight-line distance, deterministically', () => {
  const sarita = getReliefSite('delhi-sarita-vihar')
  const expected = [
    'delhi-okhla-collection-hub',
    'delhi-narela-collection-hub',
    'mumbai-marol-collection-hub',
    'mumbai-wadala-collection-hub',
  ]

  const ranked = rankByProximity(sarita, COLLECTION_POINTS)
  assert.deepEqual(ranked.map((row) => row.place.id), expected)
  assert.ok(Math.abs(ranked[0].km - 3.143) < 0.01)
  assert.ok(Math.abs(ranked[1].km - 42.683) < 0.01)
  assert.deepEqual(ranked.map((row) => row.scope), ['same-city', 'same-city', 'cross-city', 'cross-city'])
  for (let index = 1; index < ranked.length; index += 1) {
    assert.ok(ranked[index].km >= ranked[index - 1].km)
  }

  // Same input, same order, whatever the input order.
  assert.deepEqual(rankByProximity(sarita, COLLECTION_POINTS).map((row) => row.place.id), expected)
  assert.deepEqual(
    rankByProximity(sarita, [...COLLECTION_POINTS].reverse()).map((row) => row.place.id),
    expected,
  )

  assert.deepEqual(rankByProximity(null, COLLECTION_POINTS), [])
  assert.deepEqual(rankByProximity(sarita, undefined), [])
  assert.deepEqual(rankByProximity(sarita, [null, { latitude: 'x', longitude: 1 }]), [])
})
