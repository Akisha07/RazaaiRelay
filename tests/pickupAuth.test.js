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


async function authenticated(t, expiry, refreshStatus = 200) {
  const { location, params } = await start(t)
  location.search = new URLSearchParams({ code: 'example', state: params.get('state') })
  const jwt = exp => 'header.' + btoa(JSON.stringify({ client_id: env.VITE_PICKUP_CLIENT, sub: 'coord', token_use: 'access', exp })) + '.sig'
  const initial = jwt(expiry)
  const renewed = jwt(Date.now() / 1000 + 900)
  let refreshes = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, login + '/oauth2/token')
    if (options.body.get('grant_type') === 'authorization_code') return Response.json({ access_token: initial, refresh_token: 'memory' })
    assert.equal(options.body.get('refresh_token'), 'memory')
    refreshes++
    return Response.json({ access_token: renewed }, { status: refreshStatus })
  })
  const api = await loadPage()
  const token = await api.finishLogin()
  return { api, token, renewed, count: () => refreshes }
}

test('approval and cancellation renew once before sending, unrelated denials never renew', async t => {
  const { api, token, renewed, count } = await authenticated(t, 1)
  const writes = []
  const send = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + renewed)
    writes.push(url)
    return Response.json({ ok: true })
  }
  await Promise.all(['approve', 'cancel'].map(action => api.missionRequest(token, '/id/' + action, undefined, 'POST', send)))
  assert.equal(count(), 1)
  assert.equal(writes.length, 2)
  for (const status of [400,403,409,503]) {
    await assert.rejects(api.missionRequest(token, '/id/cancel', undefined, 'POST', async () =>
      Response.json({ message: 'rejected' }, { status })), { status })
  }
  assert.equal(count(), 1)
})

test('unexpected 401 refreshes but never replays an approval POST', async t => {
  const { api, token, count } = await authenticated(t, Date.now() / 1000 + 600)
  let attempts = 0
  await assert.rejects(api.missionRequest(token, '/id/approve', undefined, 'POST', async () => {
    attempts++
    return Response.json({}, { status: 401 })
  }), /Session renewed/)
  assert.equal(attempts, 1)
  assert.equal(count(), 1)
})

test('failed refresh requires reauthentication before a cancellation can be sent', async t => {
  const { api, token } = await authenticated(t, 1, 400)
  await assert.rejects(api.missionRequest(token, '/id/cancel', undefined, 'POST', assert.fail), { status: 401 })
})


test('interactive PKCE recovery rejects another subject and resumes the same mounted handle', async t => {
  const { api, token, renewed } = await authenticated(t, 1, 400)
  let responseToken = 'header.' + btoa(JSON.stringify({ sub: 'other', client_id: env.VITE_PICKUP_CLIENT, token_use: 'access' })) + '.sig'
  const verifiers = []
  globalThis.fetch.mock.mockImplementation(async (url, { body }) => {
    assert.equal(url, login + '/oauth2/token')
    assert.equal(body.get('code'), 'callback')
    verifiers.push(body.get('code_verifier'))
    return Response.json({ access_token: responseToken, refresh_token: 'new' })
  })
  const states = []
  window.open = () => ({ close() {}, location: { replace(url) {
    const state = new URL(url).searchParams.get('state')
    states.push(state)
    const channel = new BroadcastChannel(state)
    channel.postMessage({ state, code: 'callback' })
    channel.close()
  } } })
  await assert.rejects(api.resumeSession(), /same team account/)
  responseToken = renewed
  await api.resumeSession()
  assert.notEqual(states[0], states[1])
  assert.notEqual(verifiers[0], verifiers[1])
  await api.missionRequest(token, '', undefined, 'GET', async (_, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer ' + renewed)
    return Response.json({})
  })
})

test('a 401 on a read permits one authenticated GET retry', async t => {
  const { api, token, count } = await authenticated(t, Date.now() / 1000 + 600)
  let reads = 0
  await api.missionRequest(token, '', undefined, 'GET', async () =>
    Response.json({}, { status: ++reads === 1 ? 401 : 200 }))
  assert.equal(reads, 2)
  assert.equal(count(), 1)
})
