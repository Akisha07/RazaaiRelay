// Local browser fixture only. No AWS client, credentials, environment file or live writes.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { createDemoFixture } from './demo-fixture.mjs'
import { manifest } from './demo-data.mjs'

const { call } = await createDemoFixture(manifest(new Date().toISOString()))
// An independent fixture for inspecting the existing park volunteer's custody.
const legacy = process.argv.includes('--legacy')
const port = legacy ? 5187 : 5186
const server = await createServer({
  configFile: false, envDir: false, envPrefix: 'DRIFT_FIXTURE_', cacheDir: 'node_modules/.vite-drift',
  server: { host: '127.0.0.1', port, strictPort: true, cors: false,
    headers: { 'Content-Security-Policy': `connect-src 'self' ws://127.0.0.1:${port} https://api.open-meteo.com` } },
  plugins: [react(), {
    name: 'in-memory-rehearsal',
    enforce: 'pre',
    transform(source, id) {
      if (id.endsWith('/src/pickupClient.js')) return source.replace(/^const api = .*/m, "const api = '/fixture'")
      if (id.endsWith('/src/main.jsx')) return "import './index.css'; import '/tests/DriftRehearsal.jsx'"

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
        const sub = legacy && token === 'Bearer volunteer' ? 'legacyVolunteer' : token.slice(7)
        const groups = token === 'Bearer volunteer' && !legacy ? '[mumbai-volunteers]' : undefined
        const result = await call(req.method + ' ' + route, body, { [key]: item },
          sub, Object.fromEntries(url.searchParams), groups)
        res.writeHead(result.statusCode, result.headers).end(result.body)
      })
    },
  }],
})
await server.listen()
server.printUrls()
