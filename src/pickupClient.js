const api = import.meta.env?.VITE_PICKUP_API
const login = import.meta.env?.VITE_PICKUP_LOGIN
const client = import.meta.env?.VITE_PICKUP_CLIENT
const redirect = 'http://localhost:5173/'
const key = 'razaai-pickup-pkce'
export const configured = /^https:\/\/[a-z0-9]+\.execute-api\.ap-southeast-2\.amazonaws\.com$/.test(api)
  && /^https:\/\/[a-z0-9-]+\.auth\.ap-southeast-2\.amazoncognito\.com$/.test(login)
  && /^[a-z0-9]{10,}$/.test(client || '')
  && typeof window !== 'undefined'
  && window.location.origin + '/' === redirect

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export async function signIn() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  sessionStorage.setItem(key, JSON.stringify({ state, verifier }))
  const params = new URLSearchParams({
    response_type: 'code', scope: 'openid', client_id: client, redirect_uri: redirect,
    state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256',
  })
  window.location.assign(login + '/oauth2/authorize?' + params)
}

export function signOut() {
  window.location.assign(login + '/logout?' + new URLSearchParams({ client_id: client, logout_uri: redirect }))
}

async function exchange() {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('code') && !params.has('error')) return null
  window.history.replaceState(null, '', '/')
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
  return body.access_token
}

// React StrictMode may mount twice. Redeem each authorization code only once.
let exchangePromise
export function finishLogin() {
  return exchangePromise ??= exchange()
}

// Send only the identities from the reviewed row. Never look up a newer offer
// to retry an action that was prepared against an older one.
export async function pickupRequest(token, task, action = 'claim', reason, fetchImpl = globalThis.fetch) {
  if (!['claim', 'release', 'complete'].includes(action)) throw new Error('Unknown pickup action.')
  let body
  if (task) {
    const { taskId, assignmentId, claimId } = task
    if (!taskId || !assignmentId || (action !== 'claim' && !claimId)) {
      throw new Error('Refresh to review the current assignment.')
    }
    body = { assignmentId }
    if (action !== 'claim') body.claimId = claimId
    if (action === 'release') body.reason = reason
  }
  const path = task ? '/' + encodeURIComponent(task.taskId) + '/' + action : ''
  const response = await fetchImpl((api || '') + '/pickups' + path, {
    method: task ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
  })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.message || 'Pickup service unavailable.')
    error.status = response.status
    throw error
  }
  return data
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
  const response = await fetchImpl((api || '') + '/missions' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
  })
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.message || 'Mission service unavailable.')
    error.status = response.status
    throw error
  }
  return data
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
