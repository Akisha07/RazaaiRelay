// Local browser fixture only. No AWS client, credentials, environment file or live writes.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { createHandler } from '../backend/service.mjs'
import { seedItem, tasks } from '../backend/catalog.mjs'
import { createFakeDb } from '../tests/fakeDynamo.mjs'

const db = createFakeDb()
db.createTable('bags', 'bundleId')
db.createTable('missions', 'missionId')
db.createTable('relief', 'PK', 'SK')
for (const task of tasks) await db.putItem({ TableName: 'bags', Item: seedItem(task) })
const handler = createHandler(db, 'bags', 'fixture', 'missions', 'staff', 'relief')
function call(routeKey, body, pathParameters, sub = 'coordinator', queryStringParameters) {
  const claims = { client_id: 'fixture', token_use: 'access', sub }
  if (sub === 'coordinator') claims['cognito:groups'] = '[staff]'
  return handler({ routeKey, body, pathParameters, queryStringParameters, requestContext: { authorizer: { jwt: { claims } } } })
}

async function seed(path, body, params) {
  const res = await call('POST /' + path, JSON.stringify(body), params)
  if (res.statusCode >= 300) throw Error(res.body)
  return JSON.parse(res.body)
}
const siteId = 'delhi-kashmere-gate'
const { request } = await seed('requests', { siteId, requestedQuantity: 10, clientRequestId: 'ten' })
await seed('requests', { siteId: 'delhi-sarita-vihar', requestedQuantity: 6, clientRequestId: 'six' })
await seed('field', { action: 'observe', clientRequestId: 'count', siteId, peopleLacking: 10,
  exposure: 'Outdoors', notes: 'Fictional initial count', ageBands: { unknown: true } })
const { missionId } = await seed('missions', { siteId, requestId: request.requestId,
  expectedRequestVersion: 1, taskIds: tasks.slice(0, 2).map(t => t.taskId) })
await seed('missions/{missionId}/approve', undefined, { missionId })

const server = await createServer({
  configFile: false, envDir: false, envPrefix: 'DRIFT_FIXTURE_', cacheDir: 'node_modules/.vite-drift',
  server: { host: '127.0.0.1', port: 5186, strictPort: true, cors: false,
    headers: { 'Content-Security-Policy': "connect-src 'self' ws://127.0.0.1:5186 https://api.open-meteo.com" } },
  plugins: [react(), {
    name: 'in-memory-rehearsal',
    enforce: 'pre',
    transform(source, id) {
      if (id.endsWith('/src/pickupClient.js')) return source.replace(/^const api = .*/m, "const api = '/fixture'")
      if (id.endsWith('/src/main.jsx')) return "import './index.css'; import '/tests/DriftRehearsal.jsx'"
      if (/\/src\/[^/]+\.jsx$/.test(id)) return source
        .replace('deployed AWS DynamoDB records', 'in-memory fixture records')
        .replace('Field reports are persisted.', 'Field reports last until server restart.')
        .replace(/live AWS/gi, 'local test').replaceAll('AWS', 'fixture')
    },
    configureServer(vite) {
      vite.middlewares.use('/fixture', async (req, res) => {
        const token = req.headers.authorization
        if (!['Bearer coordinator', 'Bearer volunteer'].includes(token)) {
          res.writeHead(403).end()
          return
        }
        const url = new URL(req.url, 'http://127.0.0.1')
        const [, resource, item, action] = url.pathname.split('/')
        const key = resource === 'missions' ? 'missionId' : 'taskId'
        const route = item ? '/' + resource + '/{' + key + '}/' + action : url.pathname
        let body = ''
        for await (const chunk of req) body += chunk
        const result = await call(req.method + ' ' + route, body, { [key]: item },
          token.slice(7), Object.fromEntries(url.searchParams))
        res.writeHead(result.statusCode, result.headers).end(result.body)
      })
    },
  }],
})
await server.listen()
server.printUrls()
