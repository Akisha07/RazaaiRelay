const api = import.meta.env?.VITE_PICKUP_API
const login = import.meta.env?.VITE_PICKUP_LOGIN
const client = import.meta.env?.VITE_PICKUP_CLIENT
const DEFAULT_REDIRECT = 'http://localhost:5173/'
const key = 'razaai-pickup-pkce'
const switchKey = 'razaai-pickup-switch-account'

export function resolveRedirectConfig(rawRedirect = import.meta.env?.VITE_PICKUP_REDIRECT) {
  const trimmed = typeof rawRedirect === 'string' ? rawRedirect.trim() : ''
  const candidate = trimmed || DEFAULT_REDIRECT
  try {
    const parsed = new URL(candidate)
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhost)) {
      return { valid: false, redirectUri: null, origin: null, pathname: '/' }
    }
    if (parsed.search || parsed.hash) {
      return { valid: false, redirectUri: null, origin: null, pathname: '/' }
    }
    const pathname = parsed.pathname || '/'
    return {
      valid: true,
      redirectUri: parsed.origin + pathname,
      origin: parsed.origin,
      pathname,
    }
  } catch {
    return { valid: false, redirectUri: null, origin: null, pathname: '/' }
  }
}


export function repackRequest(token, body) {
  return callJsonApi(api + '/repack', { token, method: 'POST', body, fetchImpl: globalThis.fetch,
    timeoutMs: DEFAULT_TIMEOUT_MS, fallbackError: 'Repack could not be confirmed.' })
}
export function isPickupConfigured({
  apiUrl = api,
  loginUrl = login,
  clientId = client,
  rawRedirect = import.meta.env?.VITE_PICKUP_REDIRECT,
  browserLocation = typeof window !== 'undefined' ? window.location : null,
} = {}) {
  const redirectConfig = resolveRedirectConfig(rawRedirect)
  if (!redirectConfig.valid || !browserLocation) return false
  const currentPath = browserLocation.pathname || '/'
  return /^https:\/\/[a-z0-9]+\.execute-api\.ap-southeast-2\.amazonaws\.com$/.test(apiUrl || '')
    && /^https:\/\/[a-z0-9-]+\.auth\.ap-southeast-2\.amazoncognito\.com$/.test(loginUrl || '')
    && /^[a-z0-9]{10,}$/.test(clientId || '')
    && browserLocation.origin + currentPath === redirectConfig.redirectUri
}

const redirectConfig = resolveRedirectConfig()
export const configuredRedirect = redirectConfig.redirectUri || DEFAULT_REDIRECT
const redirect = redirectConfig.redirectUri
export const configured = isPickupConfigured()

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function scannedLabel() {
  return /^#bag=([A-F0-9]{8})$/.exec(window.location.hash)?.[1] ?? ''
}

// Keep the permanent fragment across refresh. Never turn a scan into a
// mission-code fragment, which would also prefill the handoff input.
export function openBundleActions(task, setTab) {
  setTab(task.state === 'DELIVERED' ? 'History' : 'Tasks')
  window.requestAnimationFrame(() => {
    document.getElementById('bag=' + task.labelCode)?.scrollIntoView({ block: 'center' })
  })
}

export function scannedBundle() {
  return /^#bundle=([a-zA-Z0-9_-]{1,64})$/.exec(window.location.hash)?.[1] ?? ''
}

// Keep both credentials in memory. The initial token is a stable handle for
// mounted React forms, even when several reads renew concurrently.
let auth
function claims(token) {
  try {
    const segment = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
    return JSON.parse(atob(segment.padEnd(Math.ceil(segment.length / 4) * 4, '=')))
  } catch { return {} }
}

async function grant(fields) {
  const response = await fetch(login + '/oauth2/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    body: new URLSearchParams({ ...fields, client_id: client }),
  })
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) throw Error('Sign-in service unavailable. Try again.')
    throw Object.assign(Error('Sign in again to continue.'), { status: 401 })
  }
  const body = await response.json()
  if (!body.access_token) throw Object.assign(Error('Sign in again to continue.'), { status: 401 })
  return body
}

function install(body, previous) {
  const token = body.access_token
  const identity = claims(token)
  if (previous && (!identity.sub || identity.sub !== claims(previous.token).sub ||
      identity.client_id !== client || identity.token_use !== 'access')) {
    throw Object.assign(Error('Use the same team account to resume.'), { status: 401 })
  }
  auth = { handle: previous?.handle ?? token, token, refresh: body.refresh_token ?? previous?.refresh,
    expiry: identity.exp * 1000 || Date.now() + (body.expires_in || 900) * 1000 }
}

async function renew(session) {
  if (!session.refresh) throw Object.assign(Error('Sign in again.'), { status: 401 })
  session.pending ??= grant({ grant_type: 'refresh_token', refresh_token: session.refresh })
    .then(body => { if (auth === session) install(body, session) })
    .finally(() => { delete session.pending })
  await session.pending
}

// The new tab returns only a one-use authorization code. The original tab
// retains the PKCE verifier and the mounted form, never a queued action.
export async function resumeSession() {
  const popup = window.open('about:blank', '_blank')
  if (!popup) throw Error('Allow a sign-in tab to resume this workspace.')
  const previous = auth
  const { url, state, verifier } = await authorization('resume-')
  const channel = new BroadcastChannel(state)
  try {
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Sign-in timed out. Try again.')), 180000)
      channel.onmessage = event => {
        clearTimeout(timer)
        if (event.data?.state === state && event.data.code) resolve(event.data.code)
        else reject(Error('Sign-in cancelled.'))
      }
      popup.location.replace(url)
    })
    const body = await grant({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier })
    if (!previous || auth !== previous) throw Error('Session changed. Check your workspace.')
    install(body, previous)
  } finally {
    channel.close()
    popup.close()
  }
}

async function authorization(prefix = '') {
  if (!redirectConfig.valid || !redirect) {
    throw new Error('OAuth redirect is not configured for this origin.')
  }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const state = prefix + base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const params = new URLSearchParams({
    response_type: 'code', scope: 'openid', client_id: client, redirect_uri: redirect,
    state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256',
  })
  return { url: login + '/oauth2/authorize?' + params, state, verifier }
}

export async function signIn() {
  const { url, state, verifier } = await authorization()
  sessionStorage.setItem(key, JSON.stringify({ state, verifier, bag: scannedLabel(), bundle: scannedBundle() }))
  window.location.assign(url)
}

export function signOut() {
  auth = null
  if (!redirect) return
  try {
    sessionStorage.removeItem(switchKey)
  } catch {
    // Ignore storage errors on sign-out.
  }
  window.location.assign(login + '/logout?' + new URLSearchParams({ client_id: client, logout_uri: redirect }))
}

export function switchAccount() {
  auth = null
  if (!redirect) return
  try {
    sessionStorage.setItem(switchKey, '1')
  } catch {
    // Ignore storage errors when switching accounts.
  }
  window.location.assign(login + '/logout?' + new URLSearchParams({ client_id: client, logout_uri: redirect }))
}

export function consumeSwitchAccountIntent() {
  if (typeof window === 'undefined') return false
  try {
    const flagged = sessionStorage.getItem(switchKey) === '1'
    if (flagged) sessionStorage.removeItem(switchKey)
    return flagged
  } catch {
    return false
  }
}

export function tokenDisplayName(token) {
  const identity = sessionIdentity(token)
  return identity?.name ?? identity?.account ?? null
}

// Display only. API authorization still comes from the verified access token.
export function sessionIdentity(token) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const padded = parts[1].replaceAll('-', '+').replaceAll('_', '/')
    const json = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, c => c.charCodeAt(0))))
    const clean = value => typeof value === 'string' && value.trim() ? value.trim() : null
    return {
      account: clean(payload.username) || clean(payload['cognito:username']) || clean(payload.sub),
      name: clean(payload.name),
      email: clean(payload.email),
      ...(clean(payload.phone_number) ? { phone: clean(payload.phone_number) } : {}),
    }
  } catch {
    return null
  }
}

async function exchange() {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('code') && !params.has('error')) return null
  window.history.replaceState(null, '', redirectConfig.pathname || '/')
  if (!redirectConfig.valid || !redirect) {
    throw new Error('OAuth redirect is not configured for this origin.')
  }
  const state = params.get('state')
  if (/^resume-[A-Za-z0-9_-]{43}$/.test(state)) {
    const channel = new BroadcastChannel(state)
    channel.postMessage({ state, code: params.get('code') })
    channel.close()
    window.close()
    return null
  }
  const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
  sessionStorage.removeItem(key)
  if (!saved?.state || saved.state !== params.get('state') || !params.get('code')) {
    throw new Error('Sign-in could not be verified. Please try again.')
  }
  const body = await grant({ grant_type: 'authorization_code', code: params.get('code'),
    redirect_uri: redirect, code_verifier: saved.verifier })
  install(body)
  // Restore only a validated public hint after PKCE and state checks.
  if (/^[a-zA-Z0-9_-]{1,64}$/.test(saved.bundle || '')) window.history.replaceState(null, '', redirectConfig.pathname + '#bundle=' + saved.bundle)
  else if (/^[A-F0-9]{8}$/.test(saved.bag)) window.history.replaceState(null, '', redirectConfig.pathname + '#bag=' + saved.bag)
  return body.access_token
}

// React StrictMode may mount twice. Redeem each authorization code only once.
let exchangePromise
export function finishLogin() {
  return exchangePromise ??= exchange()
}

const DEFAULT_TIMEOUT_MS = 12000

function combineAbortSignals(externalSignal, timeoutMs) {
  if (!externalSignal && !(timeoutMs > 0)) {
    return { signal: undefined, cleanup: () => {}, didTimeout: () => false }
  }
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => controller.abort(externalSignal.reason)
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const timer = timeoutMs > 0
    ? setTimeout(() => {
      timedOut = true
      controller.abort(new Error('Request timed out.'))
    }, timeoutMs)
    : null
  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer)
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
    },
    didTimeout: () => timedOut,
  }
}

async function callJsonApi(url, { token, method, body, fetchImpl, signal, timeoutMs, fallbackError }) {
  if (!auth || auth.handle !== token) return sendJson(url, { token, method, body, fetchImpl, signal, timeoutMs, fallbackError })
  if (Date.now() + 60000 >= auth.expiry) await renew(auth)
  const session = auth
  const send = () => sendJson(url, { token: auth.token, method, body, fetchImpl, signal, timeoutMs, fallbackError })
  try {
    return await send()
  } catch (error) {
    if (error.status !== 401) throw error
    if (session === auth) await renew(session)
    if (method === 'GET') return send()
    throw Object.assign(Error('Session renewed. Check current records before submitting again.'), { renewed: true })
  }
}

export function saveIntake(token, stock, body) {
  return callJsonApi(api + (stock ? '/stock' : '/places'), { token, method: 'POST', body,
    fetchImpl: globalThis.fetch, timeoutMs: DEFAULT_TIMEOUT_MS, fallbackError: 'Unable to save. Refresh and check records.' })
}

async function sendJson(url, { token, method, body, fetchImpl, signal, timeoutMs, fallbackError }) {
  const { signal: combinedSignal, cleanup, didTimeout } = combineAbortSignals(signal, timeoutMs)
  let response
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(combinedSignal ? { signal: combinedSignal } : {}),
      redirect: 'error',
    })
  } catch (err) {
    cleanup()
    if (signal?.aborted && !didTimeout()) throw err
    const error = new Error(didTimeout()
      ? 'The request timed out before the server confirmed the outcome.'
      : 'Network error reaching the service. The outcome could not be confirmed.')
    error.uncertain = true
    error.timedOut = didTimeout()
    throw error
  }
  cleanup()

  let data
  try {
    data = await response.json()
  } catch {
    const error = new Error(response.ok
      ? 'Received an unreadable response from the service.'
      : fallbackError + ' (status ' + response.status + ')')
    error.status = response.status
    error.uncertain = true
    throw error
  }

  if (!response.ok) {
    const error = new Error(response.status === 403 ? 'Access denied for this action. Your session is still open.'
      : data?.message || fallbackError)
    error.status = response.status
    error.data = data
    error.uncertain = response.status >= 500
    throw error
  }
  return data
}

// Send only the identities from the reviewed row. Never look up a newer offer
// to retry an action that was prepared against an older one.
export async function pickupRequest(token, task, action = 'claim', reason, fetchImpl = globalThis.fetch) {
  if (!['claim', 'release', 'complete', 'arrive', 'deliver', 'problem'].includes(action)) throw new Error('Unknown pickup action.')
  let body
  if (task) {
    const { taskId, assignmentId, claimId } = task
    if (!taskId || !assignmentId || (action !== 'claim' && !claimId)) {
      throw new Error('Refresh to review the current assignment.')
    }
    body = { assignmentId }
    if (action !== 'claim') body.claimId = claimId
    if (action === 'release' || action === 'problem') body.reason = reason
    if (['complete', 'arrive', 'deliver'].includes(action) && task.missionId) body.missionId = task.missionId
    if (action === 'complete' && reason) {
      body.bundleId = reason.bundleId
      body.collectionMethod = reason.collectionMethod
    }
    if (action === 'arrive' && reason) {
      body.method = reason.method
      if (reason.position) body.position = reason.position
    }
    if (action === 'arrive' || action === 'deliver') body.labelCode = task.labelCode
  }
  const path = task ? '/' + encodeURIComponent(task.taskId) + '/' + action : ''
  return callJsonApi((api || '') + '/pickups' + path, {
    token,
    method: task ? 'POST' : 'GET',
    body,
    fetchImpl,
    timeoutMs: fetchImpl === globalThis.fetch ? DEFAULT_TIMEOUT_MS : 0,
    fallbackError: 'Pickup service unavailable.',
  })
}

// Coordinator routes. The backend decides the role from the signed token; the
// frontend only renders whatever the service allows.
export async function missionRequest(
  token,
  path = '',
  body,
  method = path || body ? 'POST' : 'GET',
  fetchImpl = globalThis.fetch,
) {
  return callJsonApi((api || '') + '/missions' + path, {
    token,
    method,
    body,
    fetchImpl,
    timeoutMs: fetchImpl === globalThis.fetch ? DEFAULT_TIMEOUT_MS : 0,
    fallbackError: 'Mission service unavailable.',
  })
}

export function fieldRequest(token, body, signal) {
  return callJsonApi((api || '') + '/field', {
    token, body, signal, method: body ? 'POST' : 'GET', fetchImpl: globalThis.fetch,
    timeoutMs: DEFAULT_TIMEOUT_MS, fallbackError: 'Field records unavailable.',
  })
}

export async function reliefRequest(
  token,
  { siteId, body, signal, fetchImpl = globalThis.fetch, timeoutMs } = {},
) {
  const query = siteId ? '?siteId=' + encodeURIComponent(siteId) : ''
  const effectiveTimeout = timeoutMs ?? (fetchImpl === globalThis.fetch ? DEFAULT_TIMEOUT_MS : 0)
  return callJsonApi((api || '') + '/requests' + query, {
    token,
    method: body !== undefined ? 'POST' : 'GET',
    body,
    signal,
    fetchImpl,
    timeoutMs: effectiveTimeout,
    fallbackError: 'Relief request service unavailable.',
  })
}

// Only an explicit coordinator denial followed by a successful pickup read
// selects the volunteer workspace. Never infer permissions from local storage.
export async function loadWorkspace(token, missions = missionRequest, pickups = pickupRequest) {
  try {
    return { role: 'Coordinator', data: await missions(token) }
  } catch (error) {
    if (error.status !== 403) throw error
    return { role: 'Volunteer', data: await pickups(token) }
  }
}
