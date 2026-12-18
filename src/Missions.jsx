import { PackageLabels } from './PackageLabels'
import { bagCode } from './drift'
import { useState } from 'react'
import { Icon } from './Art'
import { getCollectionPoint, getReliefSite } from './geography'
import { formatIstTimestamp } from './weather'

const recoveryReasonLabels = {
  UNAVAILABLE: 'Volunteer unavailable',
  DELAYED: 'Timing problem',
  OTHER: 'Another problem',
}

function recoveryLabel(reason) {
  return recoveryReasonLabels[reason] ?? 'Volunteer release'
}

function plainPickupStep(task, isDraft) {
  if (task.state === 'DELIVERED') return 'Volunteer-reported handoff'
  if (task.state === 'PICKED_UP') return 'With volunteer (Collected at hub)'
  if (task.state === 'CLAIMED') return 'Reserved · Claimed (not yet collected)'
  if (task.recoveryReason && !isDraft) return 'Released · ' + recoveryLabel(task.recoveryReason)
  return isDraft ? 'Reserved (Draft)' : 'Unclaimed pickup'
}

export function Missions({
  mode = 'demo',
  demoState,
  liveAwsData = null,
  awsBusy = false,
  awsMessage = '',
  awsMessageWarn = false,
  onApproveAwsMission,
  onCancelAwsMission,
  onRefreshAws,
  onInspectSupplies,
  onOpenSite,
}) {
  const isAwsMode = mode === 'aws'
  const [printing, setPrinting] = useState(false)
  const [expandedMissionId, setExpandedMissionId] = useState(null)

  if (isAwsMode) {
    const missions = Array.isArray(liveAwsData?.missions) ? liveAwsData.missions : []
    const inventory = Array.isArray(liveAwsData?.inventory) ? liveAwsData.inventory : []
    const pointArea = id => inventory.find(p => p.id === id)?.name ?? 'Collection point'

    if (printing) return <PackageLabels missions={missions} inventory={inventory} close={() => setPrinting(false)} />

    const ordered = [
      ...missions.filter(m => m.state === 'DRAFT').reverse(),
      ...missions.filter(m => m.state === 'APPROVED').reverse(),
      ...missions.filter(m => m.state === 'CANCELLED').reverse(),
    ]

    const statusCounts = {
      Draft: missions.filter(m => m.state === 'DRAFT').length,
      Approved: missions.filter(m => m.state === 'APPROVED').length,
      Cancelled: missions.filter(m => m.state === 'CANCELLED').length,
    }

    return (
      <div className="phase1-stack">
        <section className="card panel" aria-labelledby="missions-heading">
          <div className="row section-title">
            <div>
              <div className="row wrap-actions">
                <h2 id="missions-heading">Live AWS Missions &amp; Custody</h2>
                <span className="pill">Live AWS Backend</span>
              </div>
              <small>Approve draft missions to release pickups to volunteers, monitor custody, or cancel unclaimed missions.</small>
            </div>
            <div className="row wrap-actions">
              {Object.entries(statusCounts).map(([label, count]) => (
                <span key={label} className="pill neutral-pill">{label}: {count}</span>
              ))}
              <button type="button" className="secondary compact-btn" onClick={() => setPrinting(true)}>Package labels</button>
              {onRefreshAws && (
                <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={onRefreshAws}>
                  <Icon name="refresh" size={13} /> {awsBusy ? 'Refreshing…' : 'Refresh AWS'}
                </button>
              )}
            </div>
          </div>

          {awsMessage && <p className={'notice' + (awsMessageWarn ? ' warning' : '')} role="status">{awsMessage}</p>}

          {ordered.length === 0 ? (
            <p className="notice">No live AWS missions recorded yet. Open a relief site under Sites to create one when free stock is available.</p>
          ) : (
            <div className="mission-progress-grid">
              {ordered.map(mission => {
                const draft = mission.state === 'DRAFT'
                const cancelled = mission.state === 'CANCELLED'
                const { claimed, total, pickedUp, delivered = 0 } = mission.progress
                const unclaimed = total - claimed
                const assignedBlankets = mission.progress.committed
                const canCancel = !cancelled && claimed === 0
                const expanded = expandedMissionId === mission.missionId

                return (
                  <article key={mission.missionId} className={'mission-card ' + (cancelled ? 'cancelled' : draft ? 'draft' : 'approved')}>
                    <div className="row">
                      <div>
                        <h3>{mission.destination === 'park' ? 'Park (Legacy live record)' : mission.destination}</h3>
                        <small>{mission.siteId ? `Linked to ${mission.destination} request` : 'Legacy unlinked live mission'}</small>
                      </div>
                      <span className={'pill' + (cancelled ? ' neutral-pill' : draft ? ' warning' : '')}>
                        {cancelled ? 'Cancelled' : draft ? 'Draft' : total && delivered === total ? 'Handoff reported' : total && pickedUp === total ? 'Collected' : 'Approved'}
                      </span>
                    </div>

                    <p>
                      {cancelled
                        ? 'Cancelled · Blankets returned to Free at collection point'
                        : `${assignedBlankets} blankets assigned to mission · ${mission.requirement} request target`}
                    </p>

                    {!draft && !cancelled && (
                      <small>
                        {claimed - pickedUp - delivered} claimed · {pickedUp} with volunteers · {delivered} delivered · {unclaimed} unclaimed pickup{unclaimed === 1 ? '' : 's'}
                      </small>
                    )}

                    <div className="row wrap-actions">
                      <button
                        type="button"
                        className="secondary compact-btn"
                        onClick={() => setExpandedMissionId(expanded ? null : mission.missionId)}
                      >
                        {mission.tasks.length} pickup{mission.tasks.length === 1 ? '' : 's'} · Inspect stock
                      </button>
                      {mission.siteId && (
                        <button type="button" className="secondary compact-btn" onClick={() => onOpenSite?.(mission.siteId)}>
                          Open site detail
                        </button>
                      )}
                    </div>

                    {expanded && (
                      <div className="explain-box">
                        {mission.tasks.map(task => (
                          <div className="parcel" key={task.taskId}>
                            <div className="custody-detail">
                              <b>Bag {bagCode(task.bundleId)} · {pointArea(task.pointId)} · {task.blankets} blankets</b>
                              {task.owner && <small>Claimed by {task.owner}</small>}
                              {task.pickedUpAt && <small>Collected by {task.owner} · {formatIstTimestamp(new Date(task.pickedUpAt))}</small>}
                              {task.arrivedAt && <small>Arrival reported · {formatIstTimestamp(new Date(task.arrivedAt))}</small>}
                              {task.deliveredAt && <small>Handoff reported by {task.deliveredBy} · {formatIstTimestamp(new Date(task.deliveredAt))}</small>}
                            </div>
                            <span className="pill neutral-pill">{plainPickupStep(task, draft)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="row wrap-actions">
                      {draft && (
                        <button type="button" className="compact-btn" disabled={awsBusy} onClick={() => onApproveAwsMission?.(mission)}>
                          Approve mission
                        </button>
                      )}
                      {canCancel && (
                        <button type="button" className="secondary mission-cancel compact-btn" disabled={awsBusy} onClick={() => onCancelAwsMission?.(mission)}>
                          Cancel mission &amp; free stock
                        </button>
                      )}
                      {!draft && !cancelled && !canCancel && (
                        <small>Locked. Only uncollected claims can be released.</small>
                      )}
                      <button type="button" className="secondary compact-btn" onClick={() => onInspectSupplies?.('all')}>
                        Inspect stock ledger
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      </div>
    )
  }

  // Offline local demo view
  const demoMissions = demoState.missions
  const demoPickups = demoState.pickups

  const statusCounts = {
    Draft: demoMissions.filter(m => m.status === 'Draft').length,
    Approved: demoMissions.filter(m => m.status === 'Approved').length,
    'In progress': demoMissions.filter(m => m.status === 'In progress').length,
    Completed: demoMissions.filter(m => m.status === 'Completed').length,
    Cancelled: demoMissions.filter(m => m.status === 'Cancelled').length,
  }

  return (
    <div className="phase1-stack">
      <section className="card panel" aria-labelledby="missions-heading">
        <div className="row section-title">
          <div>
            <h2 id="missions-heading">Missions &amp; Custody Progress</h2>
            <small>Demo dispatch batches from fictional collection points to relief sites.</small>
          </div>
          <div className="row wrap-actions">
            {Object.entries(statusCounts).map(([label, count]) => (
              <span key={label} className="pill neutral-pill">{label}: {count}</span>
            ))}
          </div>
        </div>

        <div className="mission-progress-grid">
          {demoMissions.map(mission => {
            const point = getCollectionPoint(mission.pointId)
            const site = getReliefSite(mission.siteId)
            const pickups = demoPickups.filter(pk => pk.missionId === mission.id)
            const unclaimed = pickups.filter(pk => pk.status === 'Unclaimed' || pk.status === 'Released').length
            const expanded = expandedMissionId === mission.id

            return (
              <article key={mission.id} className={'mission-card ' + mission.status.toLowerCase().replace(/\s+/g, '-')}>
                <div className="row">
                  <div>
                    <h3>{site?.displayName ?? 'Relief site'}</h3>
                    <small>{site?.area}, {site?.city}</small>
                  </div>
                  <span className={'pill' + (mission.status === 'Draft' ? ' warning' : mission.status === 'Approved' ? ' cobalt' : '')}>
                    {mission.status}
                  </span>
                </div>

                <p>
                  Collect from <b>{point?.displayName ?? 'Collection point'}</b> → Deliver to <b>{site?.area}</b>
                </p>

                <div className="row wrap-actions">
                  <button
                    type="button"
                    className="secondary compact-btn"
                    onClick={() => setExpandedMissionId(expanded ? null : mission.id)}
                  >
                    {mission.blankets} blankets ({pickups.length} pickup{pickups.length === 1 ? '' : 's'} · {unclaimed} unclaimed pickup{unclaimed === 1 ? '' : 's'})
                  </button>
                  <button
                    type="button"
                    className="secondary compact-btn"
                    onClick={() => onOpenSite?.(mission.siteId)}
                  >
                    Open site detail
                  </button>
                </div>

                <small>Deliver by {mission.deliverBy}</small>

                {expanded && (
                  <div className="explain-box">
                    <b>Pickup steps for this mission:</b>
                    <ul className="plain-list">
                      {pickups.map(pk => (
                        <li key={pk.id}>
                          <b>{pk.blankets} blankets</b> · Status: <b>{pk.status}</b>
                          {pk.volunteerName && ` · ${pk.volunteerName}`}
                          {pk.deliveredAt && ` · Delivered ${formatIstTimestamp(new Date(pk.deliveredAt))}`}
                          {!pk.deliveredAt && pk.collectedAt && ` · Collected ${formatIstTimestamp(new Date(pk.collectedAt))}`}
                          {!pk.collectedAt && pk.claimedAt && ` · Claimed ${formatIstTimestamp(new Date(pk.claimedAt))}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}
