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
