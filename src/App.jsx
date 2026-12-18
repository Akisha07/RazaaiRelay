import {
  configured,
  configuredRedirect,
  consumeSwitchAccountIntent,
  finishLogin,
  fieldRequest,
  loadWorkspace,
  missionRequest,
  reliefRequest,
  signIn,
  signOut,
  switchAccount,
  tokenDisplayName,
} from './pickupClient'
import { useEffect, useRef, useState } from 'react'
import { fetchWeather } from './weather'
import { CITY_WEATHER_LOCATIONS } from './geography'
import {
  buildCreateRequestPayload,
  buildLinkedMissionPayload,
  eligibleBundles,
  formatLinkedMissionConflict,
} from './operations'
import { createInitialDemoState } from './reliefDomain'
import { SitesView } from './SitesView'
import { SiteDetailView } from './SiteDetailView'
import { SuppliesView } from './SuppliesView'
import { Missions } from './Missions'
import { Pickups } from './Pickups'
import { Icon } from './Art'
import './App.css'

function subscribeWeatherFetch(signal, onReady, onError) {
  fetchWeather({ locations: CITY_WEATHER_LOCATIONS, forecastDays: 2, signal }).then(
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
            <b>Mode ({isAwsMode ? 'Live AWS Connected' : 'Offline Local Demo'}):</b>{' '}
            {isAwsMode
              ? 'Requests (GET/POST /requests), physical stock & reservations (GET /missions), and mission create/approve/cancel execute against your deployed AWS Lambda & DynamoDB stack in ap-southeast-2.'
              : 'All requests, missions, and inventory are local browser seed data only.'}
          </li>
          <li><b>Field observations</b> {isAwsMode ? 'Signed reports and coordinator checks are stored separately. Coordinator review does not imply independent confirmation.' : 'Local demo snapshots only.'}</li>
          <li><b>Weather telemetry:</b> Real hourly and 18:00–08:00 IST overnight forecasts come from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>. Weather never modifies blanket counts.</li>
          <li><b>Public shelter listings:</b> Non-participant public references carry clickable source links and receive zero stock.</li>
        </ul>
      </div>
    </div>
  )
}

export function CoordinatorShell({ session, onExitPreview, onResetDemo, demoState, setDemoState }) {
  const isAwsMode = Boolean(session)
  const [tab, setTab] = useState('Sites')
  const [selectedSiteId, setSelectedSiteId] = useState(null)
  const [suppliesCity, setSuppliesCity] = useState('all')
  const [now, setNow] = useState(Date.now)
  const [menuOpen, setMenuOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [resetNotice, setResetNotice] = useState('')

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
    if (!session?.token) return
    const controller = new AbortController()
    const generation = ++fieldGeneration.current
    fieldRequest(session.token, undefined, controller.signal).then(
      result => { if (generation === fieldGeneration.current) setField({ ...result, status: 'ready' }) },
      () => { if (!controller.signal.aborted && generation === fieldGeneration.current) setField({ status: 'error', observations: [], events: [] }) },
    )
    reliefRequest(session.token, { signal: controller.signal }).then(
      res => { if (generation === fieldGeneration.current) setAwsRequestsState({ status: 'ready', items: res.requests ?? [] }) },
      error => {
        if (controller.signal.aborted) return
        if ([401, 403].includes(error.status)) {
          session.onExpired()
          return
        }
        setAwsRequestsState(prev => ({ status: 'error', items: prev.items }))
      },
    )
    return () => controller.abort()
  }, [session])

  async function syncLiveAws({ siteId } = {}) {
    if (!session?.token) return { expired: false, data: liveAwsData, requests: awsRequestsState.items }
    const generation = ++fieldGeneration.current
    const [missionsRes, requestsRes, fieldRes] = await Promise.allSettled([
      missionRequest(session.token),
      siteId ? reliefRequest(session.token, { siteId }) : reliefRequest(session.token),
      fieldRequest(session.token),
    ])
    if (generation === fieldGeneration.current) {
      setField(fieldRes.status === 'fulfilled' && missionsRes.status === 'fulfilled'
        ? { ...fieldRes.value, status: 'ready' }
        : { status: 'error', observations: [], events: [] })
    }

    let nextData = liveAwsData
    let nextRequests = awsRequestsState.items
    for (const res of [missionsRes, requestsRes]) {
      if (res.status === 'rejected' && [401, 403].includes(res.reason?.status)) {
        session.onExpired()
        return { expired: true, data: nextData, requests: nextRequests }
      }
    }

    if (missionsRes.status === 'fulfilled') {
      nextData = missionsRes.value
      setLiveAwsData(nextData)
    }
    if (requestsRes.status === 'fulfilled') {
      const fetched = requestsRes.value.requests ?? []
      nextRequests = siteId ? upsertSiteRequest(awsRequestsState.items, siteId, fetched) : fetched
      setAwsRequestsState({ status: 'ready', items: nextRequests })
    } else {
      setAwsRequestsState(prev => ({ status: 'error', items: prev.items }))
    }
    return { expired: false, data: nextData, requests: nextRequests }
  }

  async function handleRefreshAws(siteId) {
    if (!isAwsMode || awsBusy) return
    setAwsBusy(true)
    setAwsMessage('')
    setAwsMessageWarn(false)
    try {
      await syncLiveAws(siteId ? { siteId } : {})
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
          ? 'Confirmed existing live AWS relief request.'
          : 'Live AWS relief request created and saved to DynamoDB.',
      }
    } catch (error) {
      if ([401, 403].includes(error.status)) {
        session.onExpired()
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
            return { ok: true, message: 'Verified: live AWS request was persisted.' }
          }
        } catch (checkError) {
          if ([401, 403].includes(checkError.status)) {
            session.onExpired()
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
      return { ok: false, uncertain: false, message: error.message || 'Could not create AWS request.' }
    } finally {
      setAwsBusy(false)
    }
  }

  async function handleCreateAwsMission({ request, selectedTaskIds }) {
    if (!session?.token || awsBusy) return null
    setAwsBusy(true)
    try {
      const payload = buildLinkedMissionPayload({ request, selectedTaskIds })
      await missionRequest(session.token, '', payload, 'POST')
      await syncLiveAws()
      return { ok: true, message: 'Live AWS Draft mission created. Approve it to release volunteer pickups.' }
    } catch (error) {
      if ([401, 403].includes(error.status)) {
        session.onExpired()
        return null
      }
      const synced = await syncLiveAws()
      if (synced.expired) return null
      if (error.status === 409) {
        const refreshedReq = synced.requests.find(r => r.siteId === request.siteId) ?? null
        const refreshedFree = eligibleBundles(synced.data?.options)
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
      if ([401, 403].includes(error.status)) {
        session.onExpired()
        return
      }
      setAwsMessageWarn(true)
      setAwsMessage(error.message || 'Could not update AWS mission.')
    } finally {
      await syncLiveAws()
      setAwsBusy(false)
    }
  }

  function handleField(body) {
    return mutateAwsMission(
      () => fieldRequest(session.token, { ...body, clientRequestId: crypto.randomUUID() }),
      body.action === 'verify' ? 'Coordinator verification saved.'
        : body.action === 'keep' ? 'Decision recorded. Demand and custody unchanged.'
          : 'Revision saved. Review remaining demand and reserve replacement bags separately.',
    )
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
    ? `${session.displayName || 'Coordinator'} - Coordinator`
    : 'Demo Coordinator - Coordinator'
  const siteState = isAwsMode ? { ...demoState, observations: field.observations, events: field.events, requests: [] } : demoState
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
              {['Sites', 'Supplies', 'Missions'].map(name => (
                <button
                  key={name}
                  type="button"
                  aria-current={tab === name && !(name === 'Sites' && selectedSiteId) ? 'page' : tab === name ? 'true' : undefined}
                  className={tab === name ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => {
                    setTab(name)
                    if (name === 'Sites') setSelectedSiteId(null)
                  }}
                >
                  {name}
                </button>
              ))}
            </nav>
          </div>

          <div className="topbar-actions">
            <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
              {isAwsMode ? 'LIVE AWS' : 'DEMO DATA'}
            </span>
            <div className="account-menu-wrap">
              <button
                type="button"
                className="account-chip-btn"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(o => !o)}
              >
                <span className="status-dot" />
                <span>{displayName}</span>
                <span className="caret" aria-hidden="true">▾</span>
              </button>
              {menuOpen && (
                <div className="account-dropdown" role="menu">
                  <div className="dropdown-header">
                    <b>{displayName}</b>
                    <small>{isAwsMode ? 'Authenticated via AWS Cognito' : 'Offline browser demo'}</small>
                  </div>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); if (session) switchAccount(); else onExitPreview() }}>
                    Switch account
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); if (session) signOut(); else onExitPreview() }}>
                    Sign out
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setAboutOpen(true) }}>
                    About this demo &amp; data sources
                  </button>
                  <button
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
                  </button>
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
                <b>LIVE AWS CONNECTED:</b> Requests, stock, and missions reflect deployed AWS DynamoDB records. {field.status === 'ready' ? 'Field reports are persisted.' : 'Field reports pending or unavailable.'} Weather is from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>.
              </>
            ) : (
              <>
                <b>DEMO DATA:</b> Sites, collection points, requests, observations, and demo stock are offline fictional data. Weather comes from <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer">Open-Meteo</a>.
              </>
            )}
          </span>
          {resetNotice && <span className="pill">{resetNotice}</span>}
        </div>
      </div>

      <main className="wrap phase1-main">
        {isAwsMode && tab === 'Sites' && field.status === 'error' && <p role="alert" className="notice warning">Could not confirm field records or custody. Refresh AWS before revising a plan.</p>}
        {isAwsMode && tab === 'Sites' && awsMessage && <p className={'notice' + (awsMessageWarn ? ' warning' : '')} role="status">{awsMessage}</p>}
        {tab === 'Sites' && !selectedSiteId && (
          <SitesView
            mode={isAwsMode ? 'aws' : 'demo'}
            demoState={siteState}
            onChangeDemoState={setDemoState}
            forecasts={forecasts}
            weatherStatus={weather.status}
            now={now}
            onOpenSite={siteId => setSelectedSiteId(siteId)}
            onRefreshWeather={handleRefreshWeather}
            liveAwsData={liveAwsData}
            liveAwsRequests={awsRequestsState.items}
            awsRequestsStatus={awsRequestsState.status}
            awsBusy={awsBusy}
            onRefreshAws={() => handleRefreshAws()}
          />
        )}

        {tab === 'Sites' && selectedSiteId && (
          <SiteDetailView
            key={selectedSiteId}
            token={session?.token}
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
            onBackToSites={() => setSelectedSiteId(null)}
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
            awsBusy={awsBusy}
            awsMessage={awsMessage}
            awsMessageWarn={awsMessageWarn}
            onApproveAwsMission={handleApproveAwsMission}
            onCancelAwsMission={handleCancelAwsMission}
            onRefreshAws={() => handleRefreshAws()}
            onInspectSupplies={city => {
              setSuppliesCity(city)
              setTab('Supplies')
            }}
            onOpenSite={siteId => {
              setSelectedSiteId(siteId)
              setTab('Sites')
            }}
          />
        )}
      </main>

      <AboutModal open={aboutOpen} isAwsMode={isAwsMode} onClose={() => setAboutOpen(false)} />
    </>
  )
}

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(configured)
  const [error, setError] = useState('')
  const [demoPreview, setDemoPreview] = useState(false)
  const [demoState, setDemoState] = useState(() => createInitialDemoState(Date.now()))
  const [volunteerMenuOpen, setVolunteerMenuOpen] = useState(false)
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
      if (!active || !token) return
      const workspace = await loadWorkspace(token)
      if (active) {
        setSession({
          token,
          displayName: tokenDisplayName(token) || workspace.role,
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

  function onExpired() {
    setSession(null)
    setError('Your session or access changed. Please sign in again.')
  }

  function handleSignIn() {
    signIn().catch(() => setError('Allow session storage in your browser to sign in.'))
  }

  if (session?.role === 'Volunteer') {
    const volName = `${session.displayName || 'Volunteer'} - Volunteer`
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
              <span className="pill">LIVE AWS</span>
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
          <Pickups session={{ ...session, onExpired }} />
        </main>
        <AboutModal open={aboutOpen} isAwsMode={true} onClose={() => setAboutOpen(false)} />
      </>
    )
  }

  if (session || demoPreview) {
    return (
      <CoordinatorShell
        session={session && { ...session, onExpired }}
        onExitPreview={() => setDemoPreview(false)}
        onResetDemo={() => setDemoState(createInitialDemoState(Date.now()))}
        demoState={demoState}
        setDemoState={setDemoState}
      />
    )
  }

  // Hero banner appears ONLY on sign-in screen
  return (
    <>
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
            {configured && (
              <button type="button" onClick={handleSignIn}>Team sign-in</button>
            )}
          </div>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-copy">
              <strong><Icon name="snow" size={14} /> Delhi &amp; Mumbai Winter Relief · Demo Pilot</strong>
              <h1>Coordinate winter blanket relief from collection point to site.</h1>
              <p>
                Ranked site overview, live AWS requests &amp; mission custody, Open-Meteo overnight forecasts, and a four-state blanket stock ledger.
              </p>
              {!loading && (
                <div className="hero-cta-row">
                  {configured && (
                    <button type="button" onClick={handleSignIn}>
                      Sign in with Team Account <Icon name="arrowRight" size={16} />
                    </button>
                  )}
                  <button type="button" className="secondary hero-alt-btn" onClick={() => setDemoPreview(true)}>
                    Open Offline Demo Workspace
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {loading ? (
          <div className="card panel"><p role="status">Verifying Cognito session and loading workspace…</p></div>
        ) : (
          <section className="welcome card">
            <div className="welcome-primary">
              <span className="tile tone0"><Icon name="lock" size={20} /></span>
              <h2>Team Sign-In (AWS Cognito)</h2>
              <p>
                Sign in with your Cognito coordinator account to access live AWS relief requests, inventory, and mission approvals. Switching accounts signs out via Cognito so credentials are requested again.
              </p>
              {configured ? (
                <button type="button" onClick={handleSignIn}>
                  Sign in with AWS Cognito <Icon name="arrowRight" size={16} />
                </button>
              ) : (
                <p className="notice warning">
                  Team sign-in expects configured origin <code>{configuredRedirect}</code>.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
            </div>

            <div className="welcome-secondary">
              <span className="tile tone1"><Icon name="mapPin" size={20} /></span>
              <h2>Explore Offline Browser Demo</h2>
              <p>
                Explore Sites, Site detail, Supplies, and Missions using local fictional seed data without signing into AWS.
              </p>
              <button type="button" className="secondary" onClick={() => setDemoPreview(true)}>
                Open Offline Demo Workspace
              </button>
            </div>
          </section>
        )}
      </main>

      <AboutModal open={aboutOpen} isAwsMode={false} onClose={() => setAboutOpen(false)} />
    </>
  )
}
