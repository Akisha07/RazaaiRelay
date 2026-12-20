import { AskRelay } from './AskRelay'
import { Intake } from './Intake'
import {
  resumeSession,
  configured,
  configuredRedirect,
  consumeSwitchAccountIntent,
  finishLogin,
  fieldRequest,
  loadWorkspace,
  missionRequest,
  repackRequest,
  reliefRequest,
  scannedBundle,
  signIn,
  signOut,
  switchAccount,

} from './pickupClient'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { fetchWeather } from './weather'
import { takeSelection } from './draftRecovery'
import { bagCode, flagEarlierCounts } from './drift'
import { CITY_WEATHER_LOCATIONS, RELIEF_SITES, PUBLIC_LISTING_REFERENCES, getReliefSite, directionsUrl } from './geography'
import {
  buildCreateRequestPayload,
  buildFieldWriteFeedback,
  buildLinkedMissionPayload,
  custodyStage,
  eligibleBundles,
  formatLinkedMissionConflict,
  reconcileSyncResult,
} from './operations'
import { createInitialDemoState, DEFAULT_FRESHNESS_THRESHOLDS } from './reliefDomain'
import { ReportInbox } from './ReportInbox'
import { ProfileAccount, AccountControls, ProfileActivity } from './ProfileAccount'
import { SitesView } from './SitesView'
import { SiteDetailView } from './SiteDetailView'
import { SuppliesView } from './SuppliesView'
import { Missions } from './Missions'
import { Pickups } from './Pickups'
import { Icon } from './Art'
import './App.css'

function subscribeWeatherFetch(signal, onReady, onError) {
  fetchWeather({ locations: [...RELIEF_SITES, ...CITY_WEATHER_LOCATIONS], forecastDays: 2, signal }).then(
    data => {
      if (!signal.aborted) onReady(data)
    },
    err => {
      if (!signal.aborted && err?.name !== 'AbortError') onError(err)
    },
  )
}

function upsertSiteRequest(items, siteId, fetched) {
  const withoutSite = items.filter(item => item.siteId !== siteId)
  return [...withoutSite, ...fetched]
}

function AboutModal({ open, isAwsMode, onClose }) {
  if (!open) return null
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="about-demo-title">
      <div className="modal-card">
        <div className="row section-title">
          <h2 id="about-demo-title">About This Demo &amp; Data Sources</h2>
          <button type="button" className="secondary compact-btn" onClick={onClose}>Close</button>
        </div>
        <ul className="plain-list">
          <li>
            <b>Mode ({isAwsMode ? 'Connected' : 'Offline Local Demo'}):</b>{' '}
            {isAwsMode
              ? 'Reports, requests and bag assignments are shared with your team.'
              : 'All requests, missions, and inventory are local browser seed data only.'}
          </li>
          <li><b>Field observations</b> {isAwsMode ? 'Signed reports and coordinator checks are stored separately. Coordinator review does not imply independent confirmation.' : 'Local demo snapshots only.'}</li>
          <li><b>Weather telemetry:</b> Real hourly and 18:00–08:00 IST overnight forecasts come from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>. Weather never modifies blanket counts.</li>
          <li><b>Public reference listings</b> · These directories do not participate in distribution.
            {PUBLIC_LISTING_REFERENCES.map(ref => <p key={ref.id}><a className="source-link" href={ref.sourceUrl} target="_blank" rel="noreferrer">{ref.label}</a></p>)}
          </li>
          <li><b>Sahaya guide:</b> Deterministic step-by-step navigation help (no generative AI or Amazon Bedrock inference is active).</li>
        </ul>
      </div>
    </div>
  )
}

function CoordinatorProfileModal({ open, session, isAwsMode, liveAwsData, awsRequestsState, field, onClose, navigate }) {
  const dialog = useRef(null)
  useEffect(() => {
    if (open) dialog.current?.showModal()
  },[open])
  if (!open) return null
  const openRequests = isAwsMode && awsRequestsState?.status === 'ready'
    ? (awsRequestsState.items ?? []).filter(r => r.status === 'OPEN' && r.outstandingQuantity > 0).length
    : null
  const unverifiedReports = isAwsMode && field?.status === 'ready'
    ? (field.observations ?? []).filter(o => o.verification === 'Unverified').length
    : null
  const activeMissions = isAwsMode && Array.isArray(liveAwsData?.missions)
    ? liveAwsData.missions.filter(m => m.state === 'DRAFT' || (m.state === 'APPROVED' && (m.progress?.delivered ?? 0) < (m.progress?.total ?? 0))).length
    : null
  return (
    <dialog className="account-dialog" ref={dialog} onCancel={onClose} aria-labelledby="coord-profile-title">
      <div className="modal-card">
        <div className="row section-title">
          <h2 id="coord-profile-title">My profile</h2>
          <button type="button" className="secondary compact-btn" onClick={onClose}>Back to workspace</button>
        </div>
        <ProfileAccount session={session} />
        <div className="profile-grid">
          <div><small>Workspace</small><b>{isAwsMode ? (session?.fixture ? 'Shared pilot team (Local rehearsal)' : 'Shared pilot team') : 'Offline browser demo'}</b></div>
          <div><small>Status</small><b>Read-only session summary</b></div>
        </div>
        {isAwsMode ? (
          <div className="explain-box">
            <b>Current workspace summary</b>
            {openRequests === 0 && activeMissions === 0 && unverifiedReports === 0 && <p>No outstanding requests, active missions or unverified reports.</p>}
            <p>
              {openRequests === null ? 'Requests: loading/unavailable' : `${openRequests} requests awaiting handoff`}
              {' · '}
              {unverifiedReports === null ? 'reports loading/unavailable' : `${unverifiedReports} unverified field report${unverifiedReports === 1 ? '' : 's'}`}
              {' · '}
              {activeMissions === null ? 'missions unavailable' : `${activeMissions} active missions`}
            </p>
          </div>
        ) : (
          <p className="notice">Offline browser sample session. Switch to a live team account to manage shared AWS records.</p>
        )}
        <small>
          Coordinators review field reports and approve blanket requests and missions. Protected claimed/collected bags cannot be silently cancelled. This summary covers the team, including historical reports.
        </small>
        {isAwsMode && <>
          <ProfileActivity loading={field.status !== 'ready' && (field.status === 'loading' ? 'Loading team activity…' : 'Team activity unavailable')}
            entries={field.events.map(e=>({key:e.id, at:e.at, title:getReliefSite(e.siteId,liveAwsData?.places?.sites)?.name || 'Team activity', detail:e.text}))}
            empty="No team activity recorded yet."/>
          <div className="row wrap-actions">{['Field reports','Missions','Sites'].map(name=>
            <button key={name} className="secondary" onClick={()=>{onClose();navigate(name)}}>{name}</button>)}</div>
          <AccountControls session={session}/>
        </>}
      </div>
    </dialog>
  )
}

export function CoordinatorShell({ session, onExpired, resumeTick = 0, onExitPreview, onResetDemo, demoState, setDemoState }) {
  const isAwsMode = Boolean(session)
  const sessionToken = session?.token
  const sessionExpiredHandler = session?.onExpired ?? onExpired
  const notifyExpired = useEffectEvent(status => sessionExpiredHandler?.(status))
  const [tab, setTab] = useState('Sites')
  const [listCity,setListCity] = useState('delhi')
  const [listScope,setListScope] = useState('featured')
  const [selectedSiteId, setSelectedSiteId] = useState(session?.review?.siteId ?? null)
  const [suppliesCity, setSuppliesCity] = useState('all')
  const [now, setNow] = useState(Date.now)
  const [menuOpen, setMenuOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [resetNotice, setResetNotice] = useState('')
  const [scannedId, setScannedId] = useState(scannedBundle)
  useEffect(() => {
    const sync = () => setScannedId(scannedBundle())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const [awsRequestsState, setAwsRequestsState] = useState(() => ({
    status: isAwsMode ? 'loading' : 'idle',
    items: [],
  }))
  const [field, setField] = useState({ status: 'loading', observations: [], events: [] })
  const fieldGeneration = useRef(0)
  const [liveAwsData, setLiveAwsData] = useState(session?.data ?? null)
  const [awsBusy, setAwsBusy] = useState(false)
  const [awsMessage, setAwsMessage] = useState('')
  const [awsMessageWarn, setAwsMessageWarn] = useState(false)

  const weatherAbortRef = useRef(null)
  const [weather, setWeather] = useState({ status: 'loading', data: null, error: null })

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    weatherAbortRef.current = controller
    subscribeWeatherFetch(
      controller.signal,
      data => setWeather({ status: 'ready', data, error: null }),
      err => setWeather({ status: 'error', data: null, error: err?.message || 'Forecast unavailable' }),
    )
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!sessionToken) return
    const controller = new AbortController()
    const generation = ++fieldGeneration.current
    fieldRequest(sessionToken, undefined, controller.signal).then(
      result => { if (generation === fieldGeneration.current) setField({ ...result, status: 'ready' }) },
      error => {
        if (controller.signal.aborted || generation !== fieldGeneration.current) return
        if (error.status === 401) return notifyExpired(error.status)
        setField(prev => ({ observations: prev.observations, events: prev.events, proposals: prev.proposals, status: 'error' }))
      },
    )
    reliefRequest(sessionToken, { signal: controller.signal }).then(
      res => { if (generation === fieldGeneration.current) setAwsRequestsState({ status: 'ready', items: res.requests ?? [] }) },
      error => {
        if (controller.signal.aborted || generation !== fieldGeneration.current) return
        if (error.status === 401) {
          notifyExpired(error.status)
          return
        }
        setAwsRequestsState(prev => ({ status: 'error', items: prev.items }))
      },
    )
    return () => controller.abort()
  }, [sessionToken])

  const [pollError, setPollError] = useState(false)
  const polling = useRef(false)
  const refreshCoverage = useEffectEvent(async () => {
    if (!sessionToken || awsBusy || polling.current || document.hidden) return
    const generation = fieldGeneration.current
    polling.current = true
    try {
      const [missions, needs] = await Promise.all([missionRequest(sessionToken), reliefRequest(sessionToken)])
      if (generation !== fieldGeneration.current) return

      // A handoff changes which observations predate delivery. Refresh
      // the evidence on version changes without polling all logs every tick.
      const nextRequests = needs.requests ?? []
      const changed = nextRequests.some(next => !awsRequestsState.items.some(prev =>
        prev.requestId === next.requestId && prev.version === next.version))
      if (changed || tab === 'Field reports' || field.status === 'error') {
        const evidence = await fieldRequest(sessionToken)
        if (generation !== fieldGeneration.current) return
        setField({ ...evidence, status: 'ready' })
      }
      setLiveAwsData(missions)
      setAwsRequestsState({ status: 'ready', items: nextRequests })
      setPollError(false)
    } catch (err) {
      if (generation !== fieldGeneration.current) return
      if (err.status === 401) notifyExpired(401)
      setPollError(true)
    } finally { polling.current = false }
  })
  useEffect(() => {
    if (!sessionToken) return
    const refresh = () => refreshCoverage()
    const interval = setInterval(refresh, 20000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [sessionToken])
  useEffect(() => {
    if (resumeTick <= 0) return
    const timer = setTimeout(() => refreshCoverage(), 0)
    return () => clearTimeout(timer)
  }, [resumeTick])

  async function syncLiveAws({ siteId, suppressRefreshBanner = false } = {}) {
    if (!sessionToken) {
      return {
        expired: false,
        stale: false,
        data: liveAwsData,
        requests: awsRequestsState.items,
        field,
        missionsOk: true,
        requestsOk: true,
        fieldOk: true,
        refreshError: '',
      }
    }
    const generation = ++fieldGeneration.current
    const [missionsRes, requestsRes, fieldRes] = await Promise.allSettled([
      missionRequest(sessionToken),
      siteId ? reliefRequest(sessionToken, { siteId }) : reliefRequest(sessionToken),
      fieldRequest(sessionToken),
    ])
    const reconciled = reconcileSyncResult({
      missionsRes,
      requestsRes,
      fieldRes,
      prevField: field,
      prevData: liveAwsData,
      prevRequests: awsRequestsState.items,
      siteId,
    })
    if (reconciled.expired) {
      sessionExpiredHandler?.(401)
      return { expired: true, stale: false, data: liveAwsData, requests: awsRequestsState.items, field, missionsOk: false, requestsOk: false, fieldOk: false, refreshError: 'Session expired' }
    }
    if (generation !== fieldGeneration.current) {
      return {
        expired: false,
        stale: true,
        data: liveAwsData,
        requests: awsRequestsState.items,
        field,
        missionsOk: false,
        requestsOk: false,
        fieldOk: false,
        refreshError: '',
      }
    }
    setField(prev => (reconciled.fieldOk
      ? reconciled.field
      : { observations: prev.observations, events: prev.events, proposals: prev.proposals, status: 'error' }))
    setLiveAwsData(prev => (reconciled.missionsOk ? reconciled.data : prev))
    setAwsRequestsState(prev => (reconciled.requestsOk
      ? { status: 'ready', items: siteId ? upsertSiteRequest(prev.items, siteId, requestsRes.value.requests ?? []) : (requestsRes.value.requests ?? []) }
      : { status: 'error', items: prev.items }))
    if (reconciled.clearPollError) setPollError(false)
    if (!suppressRefreshBanner && missionsRes.status === 'rejected') {
      setAwsMessageWarn(true)
      setAwsMessage('Refresh failed. Check missions before repeating a save. ' + (missionsRes.reason?.message || ''))
    }
    return {
      expired: false,
      stale: false,
      data: reconciled.data,
      requests: reconciled.requests,
      field: reconciled.field,
      missionsOk: reconciled.missionsOk,
      requestsOk: reconciled.requestsOk,
      fieldOk: reconciled.fieldOk,
      refreshError: reconciled.refreshError,
    }
  }

  async function handleRefreshAws(siteId) {
    if (!isAwsMode || awsBusy) return null
    setAwsBusy(true)
    setAwsMessage('')
    setAwsMessageWarn(false)
    try {
      return await syncLiveAws(siteId ? { siteId } : {})
    } finally {
      setAwsBusy(false)
    }
  }

  async function handleCreateAwsRequest({ siteId, requestedQuantity, clientRequestId }) {
    if (!session?.token || awsBusy) return null
    setAwsBusy(true)
    try {
      const res = await reliefRequest(session.token, {
        body: buildCreateRequestPayload({ siteId, requestedQuantity, clientRequestId }),
      })
      await syncLiveAws()
      return {
        ok: true,
        message: res.replay
          ? 'Confirmed existing relief request.'
          : 'relief request created and saved to DynamoDB.',
      }
    } catch (error) {
      if (error.status === 401) {
        session.onExpired(error.status)
        return null
      }
      if (error.uncertain) {
        try {
          const check = await reliefRequest(session.token, { siteId })
          const persisted = (check.requests ?? []).find(item => item.clientRequestId === clientRequestId)
          setAwsRequestsState(prev => ({
            status: 'ready',
            items: upsertSiteRequest(prev.items, siteId, check.requests ?? []),
          }))
          if (persisted) {
            return { ok: true, message: 'Verified: request was persisted.' }
          }
        } catch (checkError) {
          if (checkError.status === 401) {
            session.onExpired(checkError.status)
            return null
          }
        }
        return {
          ok: false,
          uncertain: true,
          message: (error.message || 'Could not confirm request save.') + ' Use Retry same request to safely verify.',
        }
      }
      await syncLiveAws()
      return { ok: false, uncertain: false, message: error.message || 'Could not create request.' }
    } finally {
      setAwsBusy(false)
    }
  }

  async function handleRepack(body) {
    if (!session || awsBusy) return
    setAwsBusy(true)
    try {
      const result = await repackRequest(session.token, body)
      const latest = await syncLiveAws()
      const children = result.bundleIds.map(id => latest.data.options.find(b => b.bundleId === id))
      if (children.some(b => !b || b.state !== 'AVAILABLE' || b.missionState)) {
        return { message: 'Repack recorded. Review the latest labels in Supplies before reserving.' }
      }
      const word = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine', 10: 'Ten' }[children.length] || String(children.length)
      return {
        children,
        message: `${word} new physical packages created. Retire the original label, physically repack the blankets, and print a separate QR label for each new package.`,
      }
    } catch (error) {
      if (error.status === 401) return session.onExpired(401)
      await syncLiveAws()
      return { message: error.message + ' Check Supplies before changing physical bags.' }
    } finally { setAwsBusy(false) }
  }

  async function handleCreateAwsMission({ request, selectedTaskIds }) {
    if (!session?.token || awsBusy) return null
    setAwsBusy(true)
    try {
      const payload = buildLinkedMissionPayload({ request, selectedTaskIds })
      await missionRequest(session.token, '', payload, 'POST')
      await syncLiveAws()
      return { ok: true, message: 'Draft mission created. Approve it to release volunteer pickups.' }
    } catch (error) {
      if (error.status === 401) {
        session.onExpired(error.status)
        return null
      }
      const synced = await syncLiveAws()
      if (synced.expired) return null
      if (error.status === 409) {
        const refreshedReq = synced.requests.find(r => r.siteId === request.siteId) ?? null
        const refreshedFree = eligibleBundles(synced.data?.options, request.cityId)
        return { ok: false, message: formatLinkedMissionConflict(error, refreshedReq, refreshedFree) }
      }
      return {
        ok: false,
        message: (error.message || 'Could not confirm mission creation.') + ' Refresh and inspect Missions before acting again.',
      }
    } finally {
      setAwsBusy(false)
    }
  }

  async function mutateAwsMission(write, successText) {
    if (!session?.token || awsBusy) return
    setAwsBusy(true)
    setAwsMessage('')
    setAwsMessageWarn(false)
    try {
      await write()
      setAwsMessage(successText)
    } catch (error) {
      if (error.status === 401) {
        session.onExpired(error.status)
        return
      }
      setAwsMessageWarn(true)
      setAwsMessage(error.message || 'Could not update mission.')
    } finally {
      await syncLiveAws()
      setAwsBusy(false)
    }
  }

  function backToSites() {
    const site = getReliefSite(selectedSiteId,liveAwsData?.places?.sites)
    if (site) setListCity(site.cityId)
    setListScope('all')
    setSelectedSiteId(null)
    window.scrollTo(0,0)
  }

  function openTab(name) {
    window.scrollTo(0,0)
    setTab(name)
    if (name === 'Field reports') handleRefreshAws()
    if (name === 'Sites') setSelectedSiteId(null)
  }

  async function handleField(body) {
    if (!sessionToken || awsBusy) return null
    const handlesOwnRefresh = ['revise', 'keep'].includes(body.action)
    const successText = body.action === 'archive' ? 'Site archived for the team. Historical records remain available.'
      : body.action === 'restore' ? 'Site restored to active planning.'
      : body.action === 'observe' ? 'Field observation saved.'
      : body.action === 'verify' ? 'Approved for planning. Review the blanket request next.'
      : body.action === 'create' ? 'Blanket request created from the verified count.'
      : body.action === 'approveSite' ? 'Site approved. Review the original observation below.'
      : ['reject', 'rejectSite'].includes(body.action) ? 'Rejection recorded. No demand changed.'
      : body.action === 'keep' ? 'Decision recorded. Blanket request and custody unchanged.'
        : 'Blanket request saved. Check remaining allocation under Plan a mission.'
    const before = awsRequestsState.items.find(r => r.siteId === body.siteId)?.requestedQuantity ?? null
    setAwsBusy(true)
    setAwsMessage('')
    setAwsMessageWarn(false)
    try {
      await fieldRequest(sessionToken, { ...body, clientRequestId: body.clientRequestId || crypto.randomUUID() })
    } catch (error) {
      if (error.status === 401) {
        sessionExpiredHandler?.(error.status)
        setAwsBusy(false)
        return null
      }
      const synced = await syncLiveAws({ suppressRefreshBanner: handlesOwnRefresh })
      setAwsMessageWarn(true)
      const failure = ['archive','restore'].includes(body.action)
        ? 'Could not confirm site ' + body.action + '. Refresh Sites before trying again. ' + (error.message || '')
        : error.message || 'Could not update blanket request.'
      setAwsMessage(failure)
      setAwsBusy(false)
      return {
        ok: false,
        persisted: false,
        uncertain: Boolean(error.uncertain),
        message: failure,
        synced,
      }
    }
    const synced = await syncLiveAws({ suppressRefreshBanner: handlesOwnRefresh })
    const feedback = buildFieldWriteFeedback({ body, before, synced, successText })
    setAwsMessageWarn(!feedback.refreshOk)
    setAwsMessage(feedback.message)
    setAwsBusy(false)
    return feedback
  }

  function handleApproveAwsMission(mission) {
    mutateAwsMission(
      () => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/approve', undefined, 'POST'),
      `Mission approved for ${mission.destination}. Unclaimed pickups are now visible to volunteers.`,
    )
  }

  function handleCancelAwsMission(mission) {
    if (!window.confirm(`Cancel mission to ${mission.destination}? Unclaimed blankets will return to Free at collection point.`)) return
    mutateAwsMission(
      () => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/cancel', undefined, 'POST'),
      `Mission cancelled. Unclaimed blankets returned to Free at collection point.`,
    )
  }

  function handleRefreshWeather() {
    weatherAbortRef.current?.abort()
    const controller = new AbortController()
    weatherAbortRef.current = controller
    setWeather(prev => ({ ...prev, status: 'loading', error: null }))
    subscribeWeatherFetch(
      controller.signal,
      data => setWeather({ status: 'ready', data, error: null }),
      err => setWeather({ status: 'error', data: null, error: err?.message || 'Forecast unavailable' }),
    )
  }

  const displayName = session
    ? session.displayName || 'Coordinator'
    : 'Demo Coordinator - Coordinator'
  const archived = liveAwsData?.places?.archivedSiteIds ?? []
  const siteState = isAwsMode ? {
    ...demoState, manualOrder: {}, thresholds: DEFAULT_FRESHNESS_THRESHOLDS,
    observations: flagEarlierCounts(field.observations, field.events), events: field.events, requests: [],
  } : demoState
  const forecasts = weather.status === 'ready' ? weather.data.locations : []

  return (
    <>
      <header className="topbar">
        <div className="wrap row">
          <div className="brand-group">
            <div className="brand">
              <span className="tile"><Icon name="layers" size={19} /></span>
              <span>Razaai<span className="accent">Relay</span></span>
            </div>
            <nav className="primary-tabs" aria-label="Coordinator sections">
              {(isAwsMode ? ['Sites', 'Field reports', 'Supplies', 'Missions'] : ['Sites', 'Supplies', 'Missions']).map(name => (
                <button
                  key={name}
                  type="button"
                  aria-current={tab === name && !(name === 'Sites' && selectedSiteId) ? 'page' : tab === name ? 'true' : undefined}
                  className={tab === name ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => openTab(name)}
                >
                  {name}
                </button>
              ))}
            </nav>
          </div>

          <div className="topbar-actions">
            <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
              {isAwsMode ? session.fixture ? 'LOCAL TEST' : 'LIVE AWS' : 'OFFLINE SAMPLE'}
            </span>
            <div className="account-menu-wrap">
              <button
                type="button"
                className="account-chip-btn"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(o => !o)}
              >
                <span className="status-dot" />
                <span>{displayName} · Profile</span>
                <span className="caret" aria-hidden="true">▾</span>
              </button>
              {menuOpen && (
                <div className="account-dropdown" role="menu">
                  <div className="dropdown-header">
                    <b>{displayName}</b>
                    <small>{isAwsMode ? 'Authenticated via team account' : 'Offline browser demo'}</small>
                  </div>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setProfileOpen(true) }}>
                    My profile
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); if (session) switchAccount(); else onExitPreview() }}>
                    Switch account
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); if (session) signOut(); else onExitPreview() }}>
                    Sign out
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setAboutOpen(true) }}>
                    About this demo &amp; data sources
                  </button>
                  {!isAwsMode && <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false)
                      onResetDemo()
                      setSelectedSiteId(null)
                      setResetNotice('Local demo reset. Saved records unchanged.')
                    }}
                  >
                    Reset demo
                  </button>}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="demo-banner" role="note">
        <div className="wrap row">
          <span>
            {isAwsMode ? (
              <>
                <b>{session.fixture ? 'In-memory rehearsal' : 'Shared AWS workspace'} · Simulated demand and stock.</b> {field.status === 'ready' ? 'Team records are shared.' : 'Field reports pending or unavailable.'} Forecast estimates from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>.
              </>
            ) : (
              <>
                <b>Offline sample · No AWS writes.</b> Sites, collection points, requests, observations, and demo stock are offline fictional data. Weather comes from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>.
              </>
            )}
          </span>
          {resetNotice && <span className="pill">{resetNotice}</span>}
        </div>
      </div>

      <main className="wrap phase1-main">
        {isAwsMode && <AskRelay key={sessionToken || session.role} role={session.role} navigate={openTab} />}
        {isAwsMode && pollError && (
          <div role="alert" className="notice warning row wrap-actions">
            <span>Automatic coverage refresh failed. Showing last loaded records — check before assigning stock.</span>
            <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={() => handleRefreshAws(selectedSiteId || undefined)}>
              {awsBusy ? 'Refreshing…' : 'Refresh now'}
            </button>
          </div>
        )}
        {isAwsMode && scannedId && (() => {
          if (Object.hasOwn(liveAwsData?.retired ?? {}, scannedId)) return <p className="notice warning">
            Retired QR · Bag {bagCode(scannedId)} was repacked. Check replacement labels in Supplies.
          </p>
          const matchedOption = (liveAwsData?.options ?? []).find(o => o.bundleId === scannedId)
          const matchedMission = (liveAwsData?.missions ?? []).find(m => m.state !== 'CANCELLED' && (m.tasks ?? []).some(t => t.bundleId === scannedId))
          const matchedTask = matchedMission?.tasks?.find(t => t.bundleId === scannedId)
          const matchedPoint = (liveAwsData?.inventory ?? []).find(p => p.id === (matchedTask?.pointId ?? matchedOption?.pointId))
          const matchedSite = matchedMission?.siteId ? getReliefSite(matchedMission.siteId, liveAwsData?.places?.sites) : null
          const previousDestination = matchedTask?.previousDestination ?? matchedOption?.previousDestination
          const stage = matchedTask ? custodyStage(matchedTask) : (matchedOption?.state === 'AVAILABLE' ? 'Available' : matchedOption?.state)
          return (
            <section className="card panel" aria-label="Scanned physical package">
              {matchedOption ? (
                <>
                  <div className="row section-title">
                    <div>
                      <small>Physical package QR · coordinator view</small>
                      <h3>Bag {bagCode(matchedOption.bundleId)} · {matchedOption.blankets} blankets</h3>
                    </div>
                    <span className="pill cobalt">{stage || 'Recorded'}</span>
                  </div>
                  <p>Collection point: <b>{matchedPoint?.name ?? matchedOption.pointId}</b>{directionsUrl(matchedPoint) ? <> · <a className="source-link" href={directionsUrl(matchedPoint)} target="_blank" rel="noreferrer">Hub directions</a></> : null}</p>
                  {previousDestination && previousDestination !== matchedMission?.destination && (
                    <p className="notice">Previous destination (cancelled mission): <b>{previousDestination}</b></p>
                  )}
                  <p>Current authorised destination: <b>{matchedMission?.destination ?? 'Unassigned at collection point'}</b>{matchedSite && directionsUrl(matchedSite) ? <> · <a className="source-link" href={directionsUrl(matchedSite)} target="_blank" rel="noreferrer">Site directions</a></> : null}</p>

                  <div className="row wrap-actions">
                    <button type="button" className="secondary compact-btn" onClick={() => setTab('Missions')}>Open Missions</button>
                    {matchedMission?.siteId && <button type="button" className="secondary compact-btn" onClick={() => { setTab('Sites'); setSelectedSiteId(matchedMission.siteId) }}>Open destination site</button>}
                    <button type="button" className="secondary compact-btn" onClick={() => { window.history.replaceState(null, '', window.location.pathname + window.location.search); setScannedId('') }}>Dismiss</button>
                  </div>
                </>
              ) : (
                <div className="row">
                  <p className="notice warning">Scanned physical package ({scannedId}) was not found in active AWS inventory.</p>
                  <button type="button" className="secondary compact-btn" onClick={() => { window.history.replaceState(null, '', window.location.pathname + window.location.search); setScannedId('') }}>Dismiss</button>
                </div>
              )}
            </section>
          )
        })()}
        {isAwsMode && tab === 'Sites' && field.status === 'error' && <p role="alert" className="notice warning">Could not confirm field records or custody. Refresh records before revising a plan.</p>}
        {isAwsMode && tab === 'Sites' && awsMessage && <p className={'notice' + (awsMessageWarn ? ' warning' : '')} role="status">{awsMessage}</p>}
        {isAwsMode && tab === 'Field reports' && <>
          {awsMessage && <p className="notice" role="status">{awsMessage}</p>}
          <ReportInbox archived={archived} field={field} observations={siteState.observations} sites={liveAwsData?.places?.sites}
            requests={awsRequestsState.status === 'ready' ? awsRequestsState.items : null}
            busy={awsBusy} refresh={() => handleRefreshAws()} save={handleField}
            open={(id, section) => {
              setSelectedSiteId(id)
              setTab('Sites')
              window.scrollTo(0, 0)
              requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ block: 'center' }))
            }} />
        </>}
        {tab === 'Sites' && !selectedSiteId && (
          <>
          <SitesView onField={handleField} cityId={listCity} setCityId={setListCity}
            siteScope={listScope} setSiteScope={setListScope}
            fixture={session?.fixture}
            setup={isAwsMode && <Intake session={session} data={liveAwsData} refresh={syncLiveAws} openSite={id => { setSelectedSiteId(id); window.scrollTo(0,0) }} />}
            mode={isAwsMode ? 'aws' : 'demo'}
            demoState={siteState}
            onChangeDemoState={setDemoState}
            fieldStatus={field.status}
            forecasts={forecasts}
            weatherStatus={weather.status}
            now={now}
            onOpenSite={siteId => { setSelectedSiteId(siteId); window.scrollTo(0,0) }}
            onRefreshWeather={handleRefreshWeather}
            liveAwsData={liveAwsData}
            liveAwsRequests={awsRequestsState.items}
            awsRequestsStatus={awsRequestsState.status}
            awsBusy={awsBusy}
            onRefreshAws={() => handleRefreshAws()}
          /></>
        )}

        {session?.review && selectedSiteId === session.review.siteId && tab === 'Sites' &&
          <p className="notice warning" role="status">Previous selection · {session.review.bags.map(b => bagCode(b.bundleId)).join(', ')}.
            Check Missions before selecting bags again. No action was retried.</p>}
        {tab === 'Sites' && selectedSiteId && archived.includes(selectedSiteId) && (
          <section className="card panel">
            <h2>{getReliefSite(selectedSiteId, liveAwsData.places.sites)?.name} · Archived</h2>
            <button onClick={backToSites}>Back to sites</button>
            <p>History is read-only. Restore from Archived sites to resume planning.</p>
            {field.events.filter(e => e.siteId === selectedSiteId).map(e =>
              <p key={e.id}>{new Date(e.at).toLocaleString()} · {e.text}</p>)}
          </section>
        )}
        {tab === 'Sites' && selectedSiteId && !archived.includes(selectedSiteId) && (
          <SiteDetailView
            key={selectedSiteId}
            fixture={session?.fixture}
            token={session?.token}
            onExpired={sessionExpiredHandler}
            fieldStatus={field.status}
            onField={handleField}
            openSite={siteId => { setSelectedSiteId(siteId); window.scrollTo(0, 0) }}
            mode={isAwsMode ? 'aws' : 'demo'}
            siteId={selectedSiteId}
            demoState={siteState}
            onChangeDemoState={setDemoState}
            forecasts={forecasts}
            weatherStatus={weather.status}
            now={now}
            actorName={session?.displayName || 'Demo Coordinator'}
            onBackToSites={backToSites}
            onRefreshWeather={handleRefreshWeather}
            onInspectSupplies={city => {
              setSuppliesCity(city)
              setTab('Supplies')
            }}
            onOpenMissions={() => setTab('Missions')}
            liveAwsData={liveAwsData}
            liveAwsRequests={awsRequestsState.items}
            awsRequestsStatus={awsRequestsState.status}
            awsBusy={awsBusy}
            onRefreshAwsSite={siteId => handleRefreshAws(siteId)}
            onCreateAwsRequest={handleCreateAwsRequest}
            onRepack={handleRepack}
            onCreateAwsMission={handleCreateAwsMission}
            onApproveAwsMission={handleApproveAwsMission}
            onCancelAwsMission={handleCancelAwsMission}
          />
        )}

        {tab === 'Supplies' && (
          <SuppliesView
            mode={isAwsMode ? 'aws' : 'demo'}
            demoState={demoState}
            onChangeDemoState={setDemoState}
            initialCityFilter={suppliesCity}
            actorName={session?.displayName || 'Demo Coordinator'}
            liveAwsData={liveAwsData}
            awsBusy={awsBusy}
            onRefreshAws={() => handleRefreshAws()}
          />
        )}

        {tab === 'Missions' && (
          <Missions
            mode={isAwsMode ? 'aws' : 'demo'}
            demoState={demoState}
            liveAwsData={liveAwsData}
            requests={awsRequestsState.items}
            unverifiedSiteIds={isAwsMode
              ? [...new Set((field.observations ?? []).map(o => o.siteId))]
                .filter(id => [...(field.observations ?? [])]
                  .filter(o => o.siteId === id)
                  .sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0) || b.reportedAt - a.reportedAt)[0]?.verification === 'Unverified')
              : []}
            awsBusy={awsBusy}
            awsMessage={awsMessage}
            awsMessageWarn={awsMessageWarn}
            onApproveAwsMission={handleApproveAwsMission}
            onCancelAwsMission={handleCancelAwsMission}
            onRefreshAws={() => handleRefreshAws()}
            onOpenSite={siteId => {
              setSelectedSiteId(siteId)
              setTab('Sites')
            }}
            onOpenFieldReports={() => openTab('Field reports')}
          />
        )}
      </main>

      <CoordinatorProfileModal
        open={profileOpen} navigate={openTab}
        session={session}
        isAwsMode={isAwsMode}
        liveAwsData={liveAwsData}
        awsRequestsState={awsRequestsState}
        field={field}
        onClose={() => setProfileOpen(false)}
      />
      <AboutModal open={aboutOpen} isAwsMode={isAwsMode} onClose={() => setAboutOpen(false)} />
    </>
  )
}

export function VolunteerShell({ session, onExpired }) {
  const [volunteerMenuOpen, setVolunteerMenuOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const volName = session.displayName || 'Volunteer'
  const volunteerSession = onExpired ? { ...session, onExpired } : session
  return (
    <>
      <header className="topbar">
        <div className="wrap row">
          <div className="brand">
            <span className="tile"><Icon name="layers" size={19} /></span>
            <span>Razaai<span className="accent">Relay</span></span>
            <span className="brand-sub">Volunteer Tasks</span>
          </div>
          <div className="topbar-actions">
            <span className="pill">{session.fixture ? 'LOCAL TEST' : 'LIVE AWS'} · Simulation</span>
            <div className="account-menu-wrap">
              <button type="button" className="account-chip-btn" onClick={() => setVolunteerMenuOpen(o => !o)}>
                <span className="status-dot" />
                <span>{volName}</span>
                <span className="caret" aria-hidden="true">▾</span>
              </button>
              {volunteerMenuOpen && (
                <div className="account-dropdown" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setVolunteerMenuOpen(false); switchAccount() }}>Switch account</button>
                  <button type="button" role="menuitem" onClick={() => { setVolunteerMenuOpen(false); signOut() }}>Sign out</button>
                  <button type="button" role="menuitem" onClick={() => { setVolunteerMenuOpen(false); setAboutOpen(true) }}>About this demo &amp; data sources</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      <main className="wrap phase1-main">
        <Pickups session={volunteerSession} />
      </main>
      <AboutModal open={aboutOpen} isAwsMode={true} onClose={() => setAboutOpen(false)} />
    </>
  )
}

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(configured)
  const [error, setError] = useState('')
  const [demoPreview, setDemoPreview] = useState(false)
  const [demoState, setDemoState] = useState(() => createInitialDemoState(Date.now()))
  const [aboutOpen, setAboutOpen] = useState(false)

  useEffect(() => {
    if (!configured) return
    const params = new URLSearchParams(window.location.search)
    if (!params.has('code') && !params.has('error') && consumeSwitchAccountIntent()) {
      signIn().catch(() => setError('Allow session storage to sign in.'))
      return
    }
    let active = true
    finishLogin().then(async token => {
      if (!active) return
      if (!token) {
        if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
          setError('Reloading clears the signed-in session. Sign in again and check your records before repeating a save.')
        }
        return
      }
      const workspace = await loadWorkspace(token)
      if (active) {
        setSession({
          token,
          displayName: workspace.role,
          review: takeSelection(token, workspace.data),
          ...workspace,
        })
      }
    }).catch(() => {
      if (active) setError('We couldn’t open your workspace. Please sign in again.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  const onExpired = useCallback(() => {
    setError('Session expired. Sign in with the same account to keep this form. Review records before repeating a save.')
  }, [])

  const [resuming, setResuming] = useState(false)
  const [resumeTick, setResumeTick] = useState(0)
  async function resume() {
    setResuming(true)
    try {
      await resumeSession()
      setError('')
      setResumeTick(n => n + 1)
    } catch (err) {
      setError(err.message)
    } finally {
      setResuming(false)
    }
  }
  const recovery = session && error && <div className="resume" role="alertdialog" aria-label="Resume workspace">
    <section className="card panel"><p>{error}</p>
      <button disabled={resuming} onClick={resume}>{resuming ? 'Waiting for sign-in…' : 'Resume sign-in'}</button>
      <button className="secondary" onClick={signOut}>Sign out</button>
    </section>
  </div>

  function handleSignIn() {
    signIn().catch(() => setError('Allow session storage in your browser to sign in.'))
  }

  const stableSession = useMemo(
    () => (session ? { ...session, onExpired } : null),
    [session, onExpired],
  )

  if (stableSession?.role === 'Volunteer') return <>{recovery}<VolunteerShell session={stableSession} /></>

  if (stableSession || demoPreview) {
    return (
      <>{recovery}<CoordinatorShell
        session={stableSession}
        onExpired={onExpired}
        resumeTick={resumeTick}
        onExitPreview={() => setDemoPreview(false)}
        onResetDemo={() => setDemoState(createInitialDemoState(Date.now()))}
        demoState={demoState}
        setDemoState={setDemoState}
      /></>
    )
  }

  // Hero banner appears ONLY on sign-in screen
  return (
    <>
      {error && <p className="wrap notice warning" role="alert">{error}</p>}
      <header className="topbar">
        <div className="wrap row">
          <div className="brand">
            <span className="tile"><Icon name="layers" size={19} /></span>
            <span>Razaai<span className="accent">Relay</span></span>
            <span className="brand-sub">Winter Relief Logistics</span>
          </div>
          <div className="topbar-actions">
            <span className="pill neutral-pill">DEMO DATA</span>
            <button type="button" className="secondary compact-btn" onClick={() => setAboutOpen(true)}>
              About demo &amp; sources
            </button>

          </div>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-copy">
              <strong><Icon name="snow" size={14} /> Delhi &amp; Mumbai · Blanket logistics simulation</strong>
              <h1>Coordinate blanket deliveries from collection point to site.</h1>
              <p>
                Ranked site overview, requests &amp; mission custody, Open-Meteo overnight forecasts, and blanket tracking.
              </p>
              {!loading && (
                <div className="hero-cta-row">
                  {configured && (
                    <button type="button" onClick={handleSignIn}>
                      Sign in with Team Account <Icon name="arrowRight" size={16} />
                    </button>
                  )}
                  <button type="button" className="secondary hero-alt-btn" onClick={() => setDemoPreview(true)}>
                    Offline sample · No AWS writes
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {loading ? (
          <div className="card panel"><p role="status">Checking sign-in and loading workspace…</p></div>
        ) : (
          !configured && <p className="notice warning">Team sign-in expects configured origin <code>{configuredRedirect}</code>.</p>
        )}
      </main>

      <AboutModal open={aboutOpen} isAwsMode={false} onClose={() => setAboutOpen(false)} />
    </>
  )
}
