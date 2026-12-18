// LEGACY DEMO MAPPING — kept as-is because plan.js, reports.js, missionContext.js
// and four test files depend on these exact IDs. The canonical demonstration
// geography (Delhi / Mumbai cities, six relief sites, four collection hubs)
// lives in geography.js. New work must use those identifiers; this module is
// retired once the planning demo is migrated.
export const DISTRIBUTION_LOCATIONS = [
  {
    id: 'railway-station-area',
    name: 'Railway Station Area',
    icon: 'train',
    weatherLocationId: 'delhi',
    demoCity: 'Delhi',
    latitude: 28.6139,
    longitude: 77.2090,
    isDemoMapping: true,
  },
  {
    id: 'hospital-area',
    name: 'Hospital Area',
    icon: 'hospital',
    weatherLocationId: 'jaipur',
    demoCity: 'Jaipur',
    latitude: 26.9124,
    longitude: 75.7873,
    isDemoMapping: true,
  },
  {
    id: 'construction-camp',
    name: 'Construction Camp',
    icon: 'hat',
    weatherLocationId: 'lucknow',
    demoCity: 'Lucknow',
    latitude: 26.8467,
    longitude: 80.9462,
    isDemoMapping: true,
  },
]

export const WEATHER_LOCATIONS = DISTRIBUTION_LOCATIONS.map(
  ({ weatherLocationId, demoCity, latitude, longitude }) => ({
    id: weatherLocationId,
    name: demoCity,
    latitude,
    longitude,
  }),
)

export const WEATHER_LINKS_BY_SITE_ID = Object.freeze(
  Object.fromEntries(
    DISTRIBUTION_LOCATIONS.map(({ id, weatherLocationId }) => [id, weatherLocationId]),
  ),
)

export function getDistributionLocation(siteId) {
  return DISTRIBUTION_LOCATIONS.find((loc) => loc.id === siteId) ?? null
}
