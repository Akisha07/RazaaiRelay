// Shared fictional locality centres, decimal degrees. Never surveyed addresses.
export const RELIEF_SITE_DATA = [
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
export const COLLECTION_POINT_DATA = [
  ['delhi-narela-collection-hub', 'Narela Collection Point', 'delhi', 28.8527, 77.0929, 'Demo Collection Point - Narela (fictional)'],
  ['delhi-okhla-collection-hub', 'Sarita Vihar Collection Point', 'delhi', 28.5350, 77.2750, 'Demo Collection Point - Sarita Vihar (fictional)'],
  ['mumbai-marol-collection-hub', 'Andheri East Collection Point', 'mumbai', 19.1096, 72.8790, 'Demo Collection Point - Andheri East (fictional)'],
  ['mumbai-wadala-collection-hub', 'Wadala Collection Point', 'mumbai', 19.0170, 72.8560, 'Demo Collection Point - Wadala (fictional)'],
]


export const regionalPoints = COLLECTION_POINT_DATA.map(([id, area, cityId, latitude, longitude]) => ({
  id, area, cityId, latitude, longitude, name: 'DEMO · ' + area + ', ' + (cityId === 'delhi' ? 'Delhi' : 'Mumbai'),
}))
export const regionalTasks = [
  ['D6A', 0, 6], ['D4B', 1, 4], ['M5C', 2, 5], ['M3D', 3, 3],
].map(([code, index, blankets]) => ({
  taskId: 'demo26-pick-' + code, bundleId: 'demo26-bag-' + code, code, blankets,
  pointId: regionalPoints[index].id, cityId: regionalPoints[index].cityId,
}))

export const PLACES_CONFIG_KEY = Object.freeze({ PK: { S: 'CONFIG#PLACES' }, SK: { S: 'ACTIVE' } })
export const STATIC_SITE_CITIES = Object.freeze(Object.fromEntries(RELIEF_SITE_DATA.map(([id, , cityId]) => [id, cityId])))

const VALID_CITIES = { delhi: 'Delhi', mumbai: 'Mumbai' }
const PLACE_ID = /^(delhi|mumbai)-[a-z0-9-]{2,64}$/
const finiteCoord = n => typeof n === 'number' && Number.isFinite(n) && n >= -180 && n <= 180

export function normalizeConfiguredPlaces(raw) {
  if (!raw || typeof raw !== 'object') return { sites: [], points: [], tasks: [] }
  const sites = (Array.isArray(raw.sites) ? raw.sites : [])
    .filter(s => s && PLACE_ID.test(s.id) && Object.hasOwn(VALID_CITIES, s.cityId) &&
      typeof s.areaName === 'string' && s.areaName.trim() && finiteCoord(s.latitude) && finiteCoord(s.longitude))
    .map(s => {
      const areaName = s.areaName.trim()
      const cityName = VALID_CITIES[s.cityId]
      return {
        id: s.id, ...(s.fieldPin && { fieldPin: true, description: s.description }),
        areaName,
        cityId: s.cityId,
        cityName,
        latitude: Number(s.latitude),
        longitude: Number(s.longitude),
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `DEMO · ${areaName} (simulated)`,
        demo: true,
      }
    })
  const points = (Array.isArray(raw.points) ? raw.points : [])
    .filter(p => p && PLACE_ID.test(p.id) && Object.hasOwn(VALID_CITIES, p.cityId) &&
      typeof (p.area || p.areaName) === 'string' && (p.area || p.areaName).trim() &&
      finiteCoord(p.latitude) && finiteCoord(p.longitude))
    .map(p => {
      const area = String(p.area || p.areaName).trim()
      const cityName = VALID_CITIES[p.cityId]
      return {
        id: p.id, ...(p.fieldPin && { fieldPin: true, description: p.description }),
        area,
        cityId: p.cityId,
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : `DEMO · ${area}, ${cityName}`,
        demo: true,
      }
    })
  const pointCities = new Map([
    ...regionalPoints.map(p => [p.id, p.cityId]),
    ...points.map(p => [p.id, p.cityId]),
  ])
  const tasks = (Array.isArray(raw.tasks) ? raw.tasks : [])
    .filter(t => t && typeof t.taskId === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(t.taskId) &&
      typeof t.bundleId === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(t.bundleId) &&
      typeof t.code === 'string' && /^[A-Z0-9]{2,8}$/.test(t.code) &&
      Number.isSafeInteger(t.blankets) && t.blankets > 0 && t.blankets <= 100000 &&
      pointCities.get(t.pointId) === t.cityId)
    .map(t => ({
      taskId: t.taskId,
      bundleId: t.bundleId,
      code: t.code,
      blankets: t.blankets,
      pointId: t.pointId,
      cityId: t.cityId,
      demo: true,
    }))
  return { sites, points, tasks }
}

export function resolvePlaces(configured, withRegional = true) {
  const clean = normalizeConfiguredPlaces(configured)
  const baseSites = RELIEF_SITE_DATA.map(([id, areaName, cityId, latitude, longitude, name]) => ({
    id, areaName, cityId, cityName: VALID_CITIES[cityId], latitude, longitude, name, demo: true,
  }))
  const knownSiteIds = new Set(baseSites.map(s => s.id))
  const extraSites = clean.sites.filter(s => !knownSiteIds.has(s.id))
  const knownPointIds = new Set(regionalPoints.map(p => p.id))
  const extraPoints = clean.points.filter(p => !knownPointIds.has(p.id))
  const knownTaskIds = new Set(regionalTasks.map(t => t.taskId))
  const extraTasks = clean.tasks.filter(t => !knownTaskIds.has(t.taskId))
  const sites = [...baseSites, ...extraSites]
  return {
    sites,
    extraSites,
    points: withRegional ? [...regionalPoints, ...extraPoints] : [],
    extraPoints: withRegional ? extraPoints : [],
    tasks: withRegional ? [...regionalTasks, ...extraTasks] : [],
    siteCities: Object.freeze(Object.fromEntries(sites.map(s => [s.id, s.cityId]))),
  }
}

export async function loadConfiguredPlaces(db, reliefTable) {
  if (!db || !reliefTable) return null
  const res = await db.getItem({ TableName: reliefTable, Key: PLACES_CONFIG_KEY, ConsistentRead: true })
  return res?.Item ? JSON.parse(res.Item.data.S) : null
}
