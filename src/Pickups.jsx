import { AskRelay } from './AskRelay'
import { DateGroups } from './DateGroups'
import { CITY_WEATHER_LOCATIONS, RELIEF_SITES, getReliefSite, directionsUrl, straightLineKm } from './geography'
import { getFreshness } from './reliefDomain'
import { overnightMinimumForPlace } from './forecast'
import { fetchWeather } from './weather'
import { formatIstTimestamp } from './weather'
import { ObservationForm } from './FieldPanel'
import { bagCode } from './drift'
import { useState, useEffect } from 'react'
import { Icon } from './Art'
import { openBundleActions, pickupRequest, scannedLabel, scannedBundle } from './pickupClient'
import { CollectionStep, DestinationStep } from './CustodySteps'
import { volunteerTasks, custodyStage, arrivalLabel } from './operations'
import { ProfileAccount, AccountControls, ProfileActivity } from './ProfileAccount'
import { useOperations } from './useOperations'

function custodyStatusLabel(task) {
  if (!task) return 'Unknown'
  if (!task.mine && ['CLAIMED', 'PICKED_UP', 'DELIVERED'].includes(task.state)) return 'Held by another volunteer'
  if (task.state === 'DELIVERED') return 'Handoff reported'
  if (task.state === 'PICKED_UP') return task.arrivedAt ? 'Arrived at destination' : 'Collected by you'
  if (task.state === 'CLAIMED') return 'Claimed by you'
  if (task.missionState === 'APPROVED') return 'Available to claim'
  if (task.missionState === 'DRAFT') return 'Awaiting coordinator approval'
  return 'Unassigned at collection point'
}

function Tracker({ task }) {
  const stage = custodyStage(task)
  return <ol className="tracker" aria-label="Bag progress">
    {['Available', 'Claimed', 'Collected', 'Arrived', 'Handoff reported'].map(step =>
      <li key={step} aria-current={stage === step ? 'step' : undefined}>{step}</li>)}
  </ol>
}

export function Pickups({ session }) {
  const { data, refresh, busy, stale, message } = useOperations(session)
  const { available, mine } = volunteerTasks(data.pickups)
  const history = data.pickups.filter(t => t.mine && t.state === 'DELIVERED')
    .sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt))
  const [tab, setTab] = useState('Tasks')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const [weather, setWeather] = useState([])
  useEffect(() => {
    const controller = new AbortController()
    fetchWeather({ locations: [...RELIEF_SITES, ...CITY_WEATHER_LOCATIONS], forecastDays: 2, signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setWeather(data.locations) })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  const [scanned, setScanned] = useState(scannedLabel)
  const [scannedId, setScannedId] = useState(scannedBundle)
  useEffect(() => {
    const update = () => {
      const code = scannedLabel()
      const bundle = scannedBundle()
      setScanned(code)
      setScannedId(bundle)
      if (code || bundle) setTab('Tasks')
    }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const scannedTask = scanned && [...mine, ...available, ...history].find(t => t.labelCode === scanned)
  const bundleTask = scannedId && data.pickups.find(t => t.bundleId === scannedId)
  const [reporting, setReporting] = useState(null)
  const [reason, setReason] = useState('UNAVAILABLE')

  const claimedActive = mine.filter(task => task.state === 'CLAIMED').length
  const collectedCount = mine.filter(task => task.state === 'PICKED_UP').length

  function release(task) {
    refresh(() => pickupRequest(session.token, task, 'release', reason),
      'Release recorded in the shared workspace. Another volunteer can claim this pickup.')
    setReporting(null)
  }


  function pickup(task) {
    const extraSites = data.places?.sites ?? []
    const point = data.collectionPoints.find(item => item.id === task.pointId)
    const site = getReliefSite(task.siteId, extraSites)
    const distance = straightLineKm(site, point)
    const low = site && overnightMinimumForPlace(site.id, weather, { on: now, extraPlaces: extraSites })
    const report = task.latest
    const isCollected = task.state === 'PICKED_UP'
    const cardClass = 'pickup-card' + (task.mine ? (isCollected ? ' collected' : ' mine') : '')

    return (
      <article id={'bag=' + task.labelCode} className={cardClass} key={task.claimId || task.assignmentId + ':' + task.taskId}>
        <div className="row">
          <div>
            <h3>{task.blankets} blankets</h3>
            <small>Bag {bagCode(task.bundleId)} · {site ? 'DEMO' : 'Legacy'} mission</small>
          </div>
          {task.mine ? (
            <span className={'pill' + (isCollected ? '' : ' cobalt')}>
              {isCollected ? 'Collected at hub' : 'Claimed by you'}
            </span>
          ) : (
            <span className="pill neutral-pill">Approved mission</span>
          )}
        </div>

        <Tracker task={task} />
        <div className="route">
          <div>
            <small>Collect from</small>
            <b>{point?.name ?? 'Confirm with coordinator'}</b>
            {directionsUrl(point) && <a className="source-link" href={directionsUrl(point)} target="_blank" rel="noreferrer">Pickup · Google Maps</a>}
          </div>
          <div>
            <small>Deliver to</small>
            <b>{site ? site.displayName + ', ' + site.city : task.destination === 'park' ? 'Park' : task.destination || 'Destination site pending'}</b>
            {directionsUrl(site) && <a className="source-link" href={directionsUrl(site)} target="_blank" rel="noreferrer">Destination · Google Maps</a>}
          </div>
        </div>

        {(!directionsUrl(point) || !directionsUrl(site)) && <small>Map coordinates missing for {[
          !directionsUrl(point) && 'collection', !directionsUrl(site) && 'destination',
        ].filter(Boolean).join(' and ')}. Confirm directions with your coordinator.</small>}
        {!task.mine && (!task.assignmentId || !task.destination) && <p className="notice warning">
          Missing {!task.assignmentId ? 'current assignment' : 'destination'}. Ask your coordinator before claiming.
        </p>}
        {distance !== null && <small>About {distance.toFixed(1)} km straight-line between stops</small>}
        <b>{task.deliverBy ? 'Deliver by ' + formatIstTimestamp(new Date(task.deliverBy)) : 'No deadline recorded'}</b>
        <small>{low ? 'Tonight · ' + site.area + ' low ' + low.minimum.toFixed(1) + ' °C · Open-Meteo model estimate, not a street measurement' : 'Overnight forecast unavailable'}</small>
        <small>{report ? (report.demo ? 'DEMO · ' : '') + report.peopleLacking + ' people reported without blankets · ' + report.exposure +
          ' · ' + (report.verified ? 'Reviewed' : 'Unverified') + ' · ' + getFreshness(report.reportedAt, now).label : 'No linked field report'}</small>
        {task.recoveryReason && !task.mine && (
          <p className="pickup-recovered">
            Replacement pickup · Previous release reason {task.recoveryReason.toLowerCase()}
          </p>
        )}

        {!task.mine && task.destination && task.assignmentId && (
          <button
            type="button"
            disabled={busy || stale}
            onClick={() => refresh(() => pickupRequest(session.token, task),
              'Pickup claimed. Review collection instructions under My Pickups.', 'claim')}
          >
            Claim pickup
          </button>
        )}

        {task.mine && task.state === 'CLAIMED' && (!task.claimId || !task.assignmentId) && (
          <p className="pickup-guidance notice warning">
            Missing {[!task.assignmentId && 'current assignment', !task.claimId && 'claim record'].filter(Boolean).join(' and ')}. Contact your coordinator before collecting.
          </p>
        )}

        {task.mine && task.state === 'CLAIMED' && task.claimId && task.assignmentId && (
          <>
            <CollectionStep task={task} disabled={busy || stale} onConfirm={match =>
              refresh(() => pickupRequest(session.token, task, 'complete', match), 'Collection recorded. The bag is with you.')}/>
            {reporting !== task.claimId ? (
              <button
                type="button"
                className="secondary pickup-release"
                disabled={busy || stale}
                onClick={() => {
                  setReason('UNAVAILABLE')
                  setReporting(task.claimId)
                }}
              >
                I can&apos;t complete this pickup
              </button>
            ) : (
              <div className="recovery-form">
                <label>
                  Reason for releasing pickup
                  <select value={reason} onChange={event => setReason(event.target.value)}>
                    <option value="UNAVAILABLE">I&apos;m no longer available</option>
                    <option value="DELAYED">I can&apos;t collect it on time</option>
                    <option value="OTHER">Another operational issue</option>
                  </select>
                </label>
                <small>
                  This package stays assigned to the mission and immediately returns to Available Pickups for replacement volunteers.
                </small>
                <div className="row">
                  <button type="button" className="secondary" onClick={() => setReporting(null)}>
                    Keep pickup
                  </button>
                  <button type="button" disabled={busy || stale} onClick={() => release(task)}>
                    Release for reassignment
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {task.mine && isCollected && task.claimId && task.assignmentId && <details>
          <summary>Report a problem</summary>
          <p>Keep the bag with you and contact your coordinator. Reporting will not release stock.</p>
          {task.issue && <p>Reported · {task.issue}</p>}
          {['Delayed', 'Destination inaccessible', 'Package damaged'].map(issue =>
            <button type="button" className="secondary" key={issue} disabled={busy || stale || task.issue === issue}
              onClick={() => refresh(() => pickupRequest(session.token, task, 'problem', issue), 'Issue recorded in the shared workspace. Keep the bag with you.')}>{issue}</button>)}
        </details>}
        {task.mine && task.state === 'PICKED_UP' && (
          <DestinationStep task={task} disabled={busy || stale} onReport={(action, evidence, onLocationError) =>
            refresh(() => pickupRequest(session.token, task, action, evidence), action === 'deliver'
              ? 'Volunteer-reported handoff saved. See History.' : 'Arrival saved. Custody remains with you.', action, onLocationError)} />
        )}
      </article>
    )
  }

  return (
    <div className="operations">
      <AskRelay key={session.token || session.role} role={session.role} navigate={setTab} />
      <nav className="vol-tabs" aria-label="Volunteer">
        {['Tasks', 'Report', 'History', 'Profile'].map(name => <button key={name} aria-pressed={tab === name}
          className={tab === name ? '' : 'secondary'} onClick={() => setTab(name)}>{name}</button>)}
      </nav>
      <div hidden={tab !== 'Report'}>
        <ObservationForm places={data.places} assignedCity={data.volunteerCity} onExpired={session.onExpired} token={session.token} onSaved={() => refresh()} />
      </div>
      {tab === 'Profile' && <section className="card panel" aria-labelledby="vol-profile-heading">
        <div className="row section-title">
          <div>
            <h2 id="vol-profile-heading">My profile</h2>
            <small>Read-only session summary from your signed-in account and active team tasks.</small>
          </div>
          <span className="pill neutral-pill">{session.fixture ? 'Local rehearsal' : 'Shared pilot team'}</span>
        </div>
        <ProfileAccount session={session} assignedCity={data.volunteerCity}/>
        <div className="profile-grid">
          <div><small>Workspace</small><b>{session.fixture ? 'In-memory rehearsal' : 'Shared AWS workspace'}</b></div>
          <div><small>Assigned city</small><b>{data.volunteerCity === 'mumbai' ? 'Mumbai' : data.volunteerCity === 'delhi' ? 'Delhi' : 'Not assigned (shared pilot)'}</b></div>
          <div><small>Claimed (awaiting collection)</small><b>{claimedActive}</b></div>
          <div><small>Bags currently with you</small><b>{collectedCount}</b></div>
          <div><small>Completed volunteer-reported handoffs</small><b>{history.length}</b></div>
        </div>
        <div className="explain-box">
          <p role="status">{busy ? 'Refreshing task summary…' : stale ? 'Last known tasks. Refresh before relying on these counts.' :
            !claimedActive && !collectedCount && !history.length ? 'No assigned bags or handoffs in this workspace yet.' :
            history.reduce((sum,t) => sum + t.blankets,0) + ' blankets reported handed off by you.'}</p>
          <b>Safety &amp; responsibility reminder</b>
          <p>Confirm physical bag QR or label ID only at pickup, keep collected bags secure until handoff, and report delays or damage promptly. Never enter private addresses or beneficiary names; no extra personal profile data is stored.</p>
        </div>
        <ProfileActivity entries={[...mine,...history].map(task=>({
          key:task.taskId,title:'Bag '+bagCode(task.bundleId)+' · '+task.destination,
          detail:task.blankets+' blankets · '+custodyStatusLabel(task),
          at:task.deliveredAt || task.arrivedAt || task.pickedUpAt || task.claimedAt,
        }))} loading={busy && 'Loading your pickups…'} empty={stale?'Refresh to see your activity.':'No pickup history yet.'}/>
        <div className="row wrap-actions">
          <button onClick={()=>setTab('Tasks')}>Back to tasks</button>
          <button className="secondary" onClick={()=>setTab('History')}>View handoff history</button>
        </div>
        <AccountControls session={session}/>
      </section>}
      {tab === 'Tasks' && <>
      <div className="row section-title">
        <div>
          <h2>Your pickups</h2>
          <small>DEMO · Fictional destinations {data.volunteerCity ? `· Assigned city: ${data.volunteerCity === 'mumbai' ? 'Mumbai' : 'Delhi'}` : ''}</small>
        </div>
        <div className="row wrap-actions">
          {data.volunteerCity && <span className="pill">{data.volunteerCity === 'mumbai' ? 'Mumbai volunteer' : 'Delhi volunteer'}</span>}
          <button type="button" className="secondary" disabled={busy} onClick={() => refresh()}>
            <Icon name="refresh" size={15} />{busy ? 'Refreshing…' : 'Refresh pickups'}
          </button>
        </div>
      </div>

      {scannedId && (
        <section className="panel pickup-card" aria-label="Scanned physical package">
          {bundleTask ? (() => {
            const scannedPoint = data.collectionPoints.find(item => item.id === bundleTask.pointId) || (bundleTask.pointName ? {
              id: bundleTask.pointId,
              name: bundleTask.pointName,
              latitude: bundleTask.latitude,
              longitude: bundleTask.longitude,
            } : null)
            const scannedSite = getReliefSite(bundleTask.siteId, data.places?.sites) || (bundleTask.siteLatitude != null ? {
              id: bundleTask.siteId,
              areaName: bundleTask.destination,
              latitude: bundleTask.siteLatitude,
              longitude: bundleTask.siteLongitude,
            } : null)
            const pickupLink = directionsUrl(scannedPoint)
            const siteLink = bundleTask.destination && directionsUrl(scannedSite)
            const showReassigned = Boolean(bundleTask.previousDestination && bundleTask.previousDestination !== bundleTask.destination)
            const actionable = Boolean(bundleTask.labelCode && (bundleTask.mine || (bundleTask.state === 'AVAILABLE' && bundleTask.missionState === 'APPROVED')))
            return (
              <>
                <div className="row">
                  <div>
                    <small>Physical package QR · live AWS record</small>
                    <h2>Bag {bagCode(bundleTask.bundleId)} · {bundleTask.blankets} blankets</h2>
                  </div>
                  <span className="pill cobalt">{custodyStatusLabel(bundleTask)}</span>
                </div>
                <p>Collection point: <strong>{scannedPoint?.name || bundleTask.pointId}</strong>{pickupLink ? <> · <a className="source-link" href={pickupLink} target="_blank" rel="noreferrer">Pickup directions</a></> : null}</p>
                {showReassigned && (
                  <p className="notice">Previous destination (cancelled mission): <strong>{bundleTask.previousDestination}</strong></p>
                )}
                {showReassigned && bundleTask.destination && (
                  <p className="notice warning">Reassigned bag. Follow the current destination below and scan the permanent QR at collection.</p>
                )}
                {bundleTask.destination ? (
                  <p>Current authorised destination: <strong>{bundleTask.destination}</strong>{siteLink ? <> · <a className="source-link" href={siteLink} target="_blank" rel="noreferrer">Delivery directions</a></> : null}</p>
                ) : !bundleTask.mine && ['CLAIMED', 'PICKED_UP', 'DELIVERED'].includes(bundleTask.state) ? (
                  <p className="notice warning">Held by another volunteer. Only the assigned volunteer can act on or view active delivery details.</p>
                ) : (
                  <p className="notice">{bundleTask.missionState === 'DRAFT' ? 'Assigned to a draft mission — awaiting coordinator approval.' : 'Currently unassigned at collection point — awaiting a replacement mission.'}</p>
                )}
                {bundleTask.recoveryReason === 'UNAVAILABLE' && (
                  <p className="notice">Released for reassignment — ready to claim.</p>
                )}
                <div className="row wrap-actions">
                  {actionable && (
                    <button type="button" className="secondary" onClick={() => openBundleActions(bundleTask, setTab)}>
                      Open bag actions
                    </button>
                  )}
                  <button type="button" className="secondary" onClick={() => { window.history.replaceState(null, '', window.location.pathname + window.location.search); setScannedId('') }}>
                    Dismiss QR view
                  </button>
                </div>
              </>
            )
          })() : (
            <div className="row">
              <p className="notice warning">{data.retiredBundleIds?.includes(scannedId)
                ? 'Retired QR. This bag was repacked. Ask the hub for the replacement label before collecting.'
                : 'This physical package QR is unavailable or has no active record in this workspace.'}</p>
              <button type="button" className="secondary" onClick={() => { window.history.replaceState(null, '', window.location.pathname + window.location.search); setScannedId('') }}>
                Dismiss
              </button>
            </div>
          )}
        </section>
      )}

      {scanned && <p className="notice">{scannedTask
        ? <a href={'#bag=' + scanned} onClick={() => scannedTask.state === 'DELIVERED' && setTab('History')}>Open bag {bagCode(scannedTask.bundleId)} · {scannedTask.destination}</a>
        : 'This label is outdated or unavailable to your account. Check with your coordinator.'}</p>}

      <p className="notice task-summary">{available.length} available · {claimedActive} claimed · {collectedCount} with you</p>

      {message && <p role="status" className={'notice' + (stale ? ' warning' : '')}>{message}</p>}

      <div className={mine.length ? "work-columns personal-first" : "work-columns"}>
        <section className="card panel">
          <div className="row">
            <h2>Available Pickups</h2>
            <span className="pill cobalt">{available.length} ready</span>
          </div>
          {available.length ? available.map(pickup) : (
            <div className="empty">
              <Icon name="truck" size={26} />
              <b>No approved pickups available</b>
              <p>Draft or unassigned inventory stays hidden until a coordinator approves a mission. Refresh to check again.</p>
            </div>
          )}
        </section>

        <section className="card panel">
          <div className="row">
            <h2>My Pickups</h2>
            <span className="pill">{mine.length} assigned</span>
          </div>
          {mine.length ? mine.map(pickup) : (
            <div className="empty">
              <Icon name="box" size={26} />
              <b>No claimed pickups yet</b>
              <p>Claim a task from Available Pickups to view hub instructions, confirm pickup, or release if unable to travel.</p>
            </div>
          )}
        </section>
      </div>
      </>}
      {tab === 'History' && <section className="card panel">
        <div className="row section-title">
          <h2>History ({history.length} reported handoff{history.length === 1 ? '' : 's'})</h2>
          <small>Complete chronological record for this volunteer</small>
        </div>
        {!history.length && <p>No handoffs reported yet.</p>}
        <DateGroups reveal={Boolean(scanned)} items={history.map(t => ({ ...t, at: t.deliveredAt }))}>{rows => rows.map(t => <article key={t.taskId} id={'bag=' + t.labelCode} className="pickup-card">
          <b>Bag {bagCode(t.bundleId)} · {t.blankets} blankets · {t.destination}</b>
          <Tracker task={t} />
          <small>Collected · {formatIstTimestamp(new Date(t.pickedUpAt))}</small>
          {t.arrivedAt && <small>{arrivalLabel(t)} · {formatIstTimestamp(new Date(t.arrivedAt))}</small>}
          <strong>Volunteer-reported handoff</strong>
          <small>{formatIstTimestamp(new Date(t.deliveredAt))} · No independent receipt verification</small>
        </article>)}</DateGroups>
      </section>}
    </div>
  )
}
