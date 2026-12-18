import { formatIstTimestamp } from './weather'
import { ObservationForm } from './FieldPanel'
import { bagCode } from './drift'
import { useState, useEffect } from 'react'
import { Icon } from './Art'
import { pickupRequest, scannedLabel } from './pickupClient'
import { volunteerTasks } from './operations'
import { useOperations } from './useOperations'

function DestinationStep({ task, disabled, onReport, scanned }) {
  const [code, setCode] = useState(scanned === task.labelCode ? scanned : '')
  const [reviewing, setReviewing] = useState(false)
  if (!task.assignmentId || !task.claimId || !task.pickedUpAt || !task.labelCode || !task.destination) {
    return <p>Collection protected. Ask the coordinator to review missing assignment or label details.</p>
  }
  const match = task.labelCode === code
  return <div className="destination-step">
    <small>Collected · {formatIstTimestamp(new Date(task.pickedUpAt))}</small>
    <label>Enter printed label code
      <input autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="8 characters"
        value={code} onChange={e => { setCode(e.target.value.trim().toUpperCase()); setReviewing(false) }} />
    </label>
    {!match && code.length >= 8 && <p role="alert">Wrong label for this mission. Check the destination and bag.</p>}
    {task.arrivedAt && <p>Arrival reported · {formatIstTimestamp(new Date(task.arrivedAt))}. Bag remains with you.</p>}
    {match && <>
      <b>Label matched · {task.destination} · {task.blankets} blankets</b>
      {!task.arrivedAt && !reviewing && <button type="button" disabled={disabled} className="secondary"
        onClick={() => onReport('arrive')}>I have arrived at this site</button>}
      {!reviewing ? <button type="button" disabled={disabled} onClick={() => setReviewing(true)}>Volunteer-reported handoff</button> :
        <>
          <p>Confirm you handed over all {task.blankets} blankets at {task.destination}. This is your report, without independent receipt verification. It cannot be undone.</p>
          <button type="button" disabled={disabled} onClick={() => onReport('deliver')}>Confirm handoff</button>
          <button type="button" className="secondary" onClick={() => setReviewing(false)}>Go back</button>
        </>}
    </>}
  </div>
}

export function Pickups({ session }) {
  const { data, refresh, busy, stale, message } = useOperations(session)
  const { available, mine } = volunteerTasks(data.pickups)
  const history = data.pickups.filter(t => t.mine && t.state === 'DELIVERED')
    .sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt))
  const [scanned, setScanned] = useState(scannedLabel)
  useEffect(() => {
    const update = () => setScanned(scannedLabel())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const scannedTask = scanned && [...mine, ...available, ...history].find(t => t.labelCode === scanned)
  const [reporting, setReporting] = useState(null)
  const [reason, setReason] = useState('UNAVAILABLE')

  const claimedActive = mine.filter(task => task.state === 'CLAIMED').length
  const collectedCount = mine.filter(task => task.state === 'PICKED_UP').length

  function release(task) {
    refresh(() => pickupRequest(session.token, task, 'release', reason),
      'Pickup released safely. Another volunteer can now claim it and the coordinator has been alerted.')
    setReporting(null)
  }

  function complete(task) {
    if (!window.confirm('Confirm that you physically collected this package? This does NOT confirm delivery to a beneficiary.')) return
    refresh(() => pickupRequest(session.token, task, 'complete'),
      'Collection at hub confirmed. Delivery has not been recorded.')
  }

  function pickup(task) {
    const point = data.collectionPoints.find(item => item.id === task.pointId)
    const isCollected = task.state === 'PICKED_UP'
    const cardClass = 'pickup-card' + (task.mine ? (isCollected ? ' collected' : ' mine') : '')

    return (
      <article id={'bag=' + task.labelCode} className={cardClass} key={task.claimId || task.assignmentId + ':' + task.taskId}>
        <div className="row">
          <div>
            <h3>{task.blankets} blankets</h3>
            <small>Bag {bagCode(task.bundleId)} · {task.destination || 'Relief'} mission {task.missionLabel}</small>
          </div>
          {task.mine ? (
            <span className={'pill' + (isCollected ? '' : ' cobalt')}>
              {isCollected ? 'Collected at hub' : 'Claimed by you'}
            </span>
          ) : (
            <span className="pill neutral-pill">Approved mission</span>
          )}
        </div>

        <div className="route">
          <div>
            <small>Collect from</small>
            <b>{point?.name ?? 'Confirm with coordinator'}</b>
          </div>
          <div>
            <small>Deliver to</small>
            <b>{task.destination || 'Destination site pending'}</b>
          </div>
        </div>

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
              'Pickup claimed. Review collection instructions under My Pickups.')}
          >
            Claim pickup
          </button>
        )}

        {task.mine && task.state === 'CLAIMED' && (!task.claimId || !task.assignmentId) && (
          <p className="pickup-guidance notice warning">
            Protected legacy claim · Contact your coordinator before proceeding.
          </p>
        )}

        {task.mine && task.state === 'CLAIMED' && task.claimId && task.assignmentId && (
          <>
            <p className="pickup-guidance">
              After receiving the bundle at {point?.name ?? 'the hub'}, confirm collection. If unable to travel, release it cleanly for reassignment.
            </p>
            <button type="button" disabled={busy || stale} onClick={() => complete(task)}>
              Confirm collected from this point
            </button>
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

        {task.mine && task.state === 'PICKED_UP' && (
          <DestinationStep key={scanned} scanned={scanned} task={task} disabled={busy || stale} onReport={action =>
            refresh(() => pickupRequest(session.token, task, action), action === 'deliver'
              ? 'Volunteer-reported handoff saved. See History.' : 'Arrival saved. Custody remains with you.')} />
        )}
      </article>
    )
  }

  return (
    <div className="operations">
      <div className="row section-title">
        <div>
          <h2>Volunteer Pickup Queue</h2>
          <small>Approved mission assignments synchronized from AWS</small>
        </div>
        <button type="button" className="secondary" disabled={busy} onClick={() => refresh()}>
          <Icon name="refresh" size={15} />{busy ? 'Refreshing…' : 'Refresh pickups'}
        </button>
      </div>

      {scanned && <p className="notice">{scannedTask
        ? <a href={'#bag=' + scanned}>Open bag {bagCode(scannedTask.bundleId)} · {scannedTask.destination}</a>
        : 'This label is outdated or unavailable to your account. Check with your coordinator.'}</p>}
      <details className="card panel">
        <summary>Submit a field observation</summary>
        <ObservationForm token={session.token} />
      </details>
      <div className="card volunteer-metrics">
        <div>
          <span className="tile tone1"><Icon name="truck" size={20} /></span>
          <b>{available.length}</b>
          <small>Available pickups waiting</small>
        </div>
        <div>
          <span className="tile tone3"><Icon name="clock" size={20} /></span>
          <b>{claimedActive}</b>
          <small>My active claims (awaiting collection)</small>
        </div>
        <div>
          <span className="tile tone0"><Icon name="check" size={20} /></span>
          <b>{collectedCount}</b>
          <small>Currently with you</small>
        </div>
      </div>

      <p className="notice">
        <b>Custody boundary:</b> Confirming collection verifies handoff at the collection point only and never marks beneficiary delivery as complete.
      </p>

      {message && <p role="status" className={'notice' + (stale ? ' warning' : '')}>{message}</p>}

      <div className="work-columns">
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
      <section className="card panel">
        <h2>History</h2>
        {!history.length && <p>No handoffs reported yet.</p>}
        {history.map(t => <article key={t.taskId} id={'bag=' + t.labelCode} className="pickup-card">
          <b>Bag {bagCode(t.bundleId)} · {t.blankets} blankets · {t.destination}</b>
          <small>Collected · {formatIstTimestamp(new Date(t.pickedUpAt))}</small>
          {t.arrivedAt && <small>Arrival reported · {formatIstTimestamp(new Date(t.arrivedAt))}</small>}
          <strong>Volunteer-reported handoff</strong>
          <small>{formatIstTimestamp(new Date(t.deliveredAt))} · No independent receipt verification</small>
        </article>)}
      </section>
    </div>
  )
}
