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

export async function signIn() {
  if (!redirectConfig.valid || !redirect) {
    throw new Error('OAuth redirect is not configured for this origin.')
  }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  sessionStorage.setItem(key, JSON.stringify({ state, verifier, bag: scannedLabel(), bundle: scannedBundle() }))
  const params = new URLSearchParams({
    response_type: 'code', scope: 'openid', client_id: client, redirect_uri: redirect,
    state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256',
  })
  window.location.assign(login + '/oauth2/authorize?' + params)
}

export function signOut() {
  if (!redirect) return
  try {
    sessionStorage.removeItem(switchKey)
  } catch {
    // Ignore storage errors on sign-out.
  }
  window.location.assign(login + '/logout?' + new URLSearchParams({ client_id: client, logout_uri: redirect }))
}

export function switchAccount() {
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
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const padded = parts[1].replaceAll('-', '+').replaceAll('_', '/')
    const json = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))
    const payload = JSON.parse(json)
    const candidate = payload.name || payload.username || payload['cognito:username']
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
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
  const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
  sessionStorage.removeItem(key)
  if (!saved?.state || saved.state !== params.get('state') || !params.get('code')) {
    throw new Error('Sign-in could not be verified. Please try again.')
  }
  const response = await fetch(login + '/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: params.get('code'), client_id: client,
      redirect_uri: redirect, code_verifier: saved.verifier,
    }),
  })
  const body = await response.json()
  if (!response.ok || !body.access_token) throw new Error('Sign-in expired. Please sign in again.')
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
    const error = new Error(data?.message || fallbackError)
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
