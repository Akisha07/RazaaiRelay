import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const redirect = 'http://localhost:5173/'
const login = 'https://example.auth.ap-southeast-2.amazoncognito.com'
const env = {
  VITE_PICKUP_API: 'https://example.execute-api.ap-southeast-2.amazonaws.com',
  VITE_PICKUP_CLIENT: 'exampleclientid',
  VITE_PICKUP_LOGIN: login,
  VITE_PICKUP_REDIRECT: redirect,
}

// Supply Vite's public build constants without reading local credentials or starting a server.
const source = readFileSync(new URL('../src/pickupClient.js', import.meta.url), 'utf8')
  .replaceAll('import.meta.env', '(' + JSON.stringify(env) + ')')
let page = 0
function loadPage() {
  return import('data:text/javascript,' + encodeURIComponent(source) + '#' + ++page)
}

async function start(t, hash = '') {
  const location = new URL(redirect)
  location.hash = hash
  let target
  location.assign = url => { target = new URL(url) }
  const storage = new Map()
  globalThis.window = { location, history: { replaceState: (_, __, path) => { location.href = new URL(path, redirect) } } }
  globalThis.sessionStorage = {
    setItem: (k, v) => storage.set(k, v),
    getItem: k => storage.get(k),
    removeItem: k => storage.delete(k),
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.sessionStorage
  })
  const client = await loadPage()
  assert.equal(client.configured, true)
  await client.signIn()
  assert.equal(target.origin + target.pathname, login + '/oauth2/authorize')
  const params = target.searchParams
  assert.equal(params.get('client_id'), env.VITE_PICKUP_CLIENT)
  assert.equal(params.get('redirect_uri'), redirect)
  assert.equal(params.get('response_type'), 'code')
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.ok(params.get('state'))
  return { location, params, storage, destination: () => target }
}

test('PKCE survives navigation, redeems once and uses the same callback for logout', async t => {
  const { location, params, storage, destination } = await start(t)
  location.search = new URLSearchParams({ code: 'example', state: params.get('state') })
  const request = t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    assert.equal(url, login + '/oauth2/token')
    assert.equal(method, 'POST')
    assert.equal(body.get('redirect_uri'), redirect)
    assert.equal(body.get('code'), 'example')
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), params.get('code_challenge'))
    return Response.json({ access_token: 'simulated' })
  })
  const client = await loadPage()
  assert.deepEqual(await Promise.all([client.finishLogin(), client.finishLogin()]), ['simulated', 'simulated'])
  assert.equal(request.mock.callCount(), 1)
  assert.equal(storage.size, 0)
  assert.equal(location.href, redirect)
  client.signOut()
  assert.equal(destination().origin + destination().pathname, login + '/logout')
  assert.equal(destination().searchParams.get('logout_uri'), redirect)
})

test('a mismatched callback state never reaches the token endpoint', async t => {
  const { location } = await start(t)
  location.search = '?code=example&state=wrong'
  const request = t.mock.method(globalThis, 'fetch', async () => assert.fail())
  const client = await loadPage()
  await assert.rejects(client.finishLogin(), /could not be verified/)
  assert.equal(request.mock.callCount(), 0)
})

test('QR routing hint survives PKCE but cannot submit a handoff or change the registered redirect', async t => {
  const { location, params } = await start(t, '#bag=FEDCBA98')
  assert.equal(params.has('bag'), false)
  location.hash = ''
  location.search = new URLSearchParams({ code: 'example', state: params.get('state') })
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ access_token: 'simulated' }))
  const client = await loadPage()
  assert.equal(await client.finishLogin(), 'simulated')
  assert.equal(client.scannedLabel(), 'FEDCBA98')
  assert.equal(request.mock.callCount(), 1)
  location.hash = '#bag=FEDCBA98&deliver=true'
  assert.equal(client.scannedLabel(), '')
})
