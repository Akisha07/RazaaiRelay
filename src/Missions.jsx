import { PackageLabels, MissionLabel } from './PackageLabels'
import { bagCode } from './drift'
import { useState } from 'react'
import { Icon } from './Art'
import { getCollectionPoint, getReliefSite } from './geography'
import { formatIstTimestamp } from './weather'
import { buildCustodyTimeline, splitMissionHistory } from './demoPresentation'

const recoveryReasonLabels = {
  UNAVAILABLE: 'Volunteer unavailable',
  DELAYED: 'Timing problem',
  OTHER: 'Another problem',
}

function DetailsLabel({expanded}) {
  return <><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>
  </svg> {expanded ? 'Close details' : 'View details'}</>
}

function recoveryLabel(reason) {
  return recoveryReasonLabels[reason] ?? 'Volunteer release'
}

function lastUpdate(task) {
  const time = [task.issueAt, task.deliveredAt, task.arrivedAt, task.pickedUpAt, task.claimedAt, task.recoveryAt]
    .map(Date.parse).filter(Number.isFinite).sort((a, b) => b - a)[0]
  return time && !(task.state === 'CLAIMED' && !task.claimedAt) ? formatIstTimestamp(new Date(time)) : 'Time not recorded'
}

function plainPickupStep(task, isDraft) {
  if (task.state === 'DELIVERED') return 'Volunteer-reported handoff'
  if (task.state === 'PICKED_UP') return task.arrivedAt ? 'Arrived · With volunteer' : 'Collected · With volunteer'
  if (task.state === 'CLAIMED') return 'Reserved · Claimed (not yet collected)'
  if (task.recoveryReason && !isDraft) return 'Released · ' + recoveryLabel(task.recoveryReason)
  return isDraft ? 'Reserved (Draft)' : 'Unclaimed pickup'
}

export function Missions({
  mode = 'demo',
  demoState,
  liveAwsData = null,
  requests = [],
  unverifiedSiteIds = [],
  awsBusy = false,
  awsMessage = '',
  awsMessageWarn = false,
  onApproveAwsMission,
  onCancelAwsMission,
  onRefreshAws,
  onOpenSite,
  onOpenFieldReports,
}) {
  const isAwsMode = mode === 'aws'
  const [historical, setHistorical] = useState(false)
  const [showAllHistory, setShowAllHistory] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [expandedMissionId, setExpandedMissionId] = useState(null)

  if (isAwsMode) {
    const all = Array.isArray(liveAwsData?.missions) ? liveAwsData.missions : []
    const missions = all.filter(m => historical ? !m.siteId : Boolean(m.siteId))
    const inventory = Array.isArray(liveAwsData?.inventory) ? liveAwsData.inventory : []
    const pointArea = id => inventory.find(p => p.id === id)?.name ?? 'Collection point'

    if (printing) return <PackageLabels missions={all} inventory={inventory} close={() => setPrinting(false)} />

    const {
      visibleMissions: ordered,
      activeCount,
      totalHistoricalCount,
      hiddenHistoricalCount,
    } = splitMissionHistory(missions, { showAllHistory, recentLimit: 5 })

    function phase(m) {
      if (m.state === 'CANCELLED') return 'Cancelled'
      if (m.state === 'DRAFT') return 'Draft'
      if (m.progress.total && m.progress.delivered === m.progress.total) return 'Completed'
      return m.progress.claimed ? 'In delivery' : 'Open for volunteers'
    }
    function phaseClass(label) {
      if (label === 'Open for volunteers') return 'pill danger'
      if (label === 'In delivery') return 'pill warning'
      if (label === 'Completed') return 'pill'
      if (label === 'Draft') return 'pill cobalt'
      return 'pill neutral-pill'
    }
    const statusCounts = {}
    for (const m of missions) statusCounts[phase(m)] = (statusCounts[phase(m)] || 0) + 1

    return (
      <div className="phase1-stack">
        <section className="card panel" aria-labelledby="missions-heading">
          <div className="row section-title">
            <div className="row wrap-actions">
              <div className="row wrap-actions">
                <h2 id="missions-heading">Missions and bags</h2>
                <span className="pill">Team</span>
              </div>
              <small>Draft holds bags. Open for volunteers allows claims. In delivery starts with a claim. Completed means all handoffs were reported. Cancelled returns unclaimed bags to stock.</small>
              <details className="concept-help">
                <summary>How mission custody works</summary>
                <p>Missions reserve free city hub bags in whole packages. Cancelling is allowed only while all bags are unclaimed. Volunteers confirm physical pickup with the permanent package QR before reporting arrival or delivery.</p>
              </details>
            </div>
            <div className="row wrap-actions">
              {Object.entries(statusCounts).map(([label, count]) => (
                <span key={label} className="pill neutral-pill">{label}: {count}</span>
              ))}
              <button type="button" className="secondary compact-btn" onClick={() => setPrinting(true)}>Package labels</button>
              {onRefreshAws && (
                <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={onRefreshAws}>
                  <Icon name="refresh" size={13} /> {awsBusy ? 'Refreshing…' : 'Refresh'}
                </button>
              )}
            </div>
          </div>

          <div className="row wrap-actions">
            <div className="scope-tabs" role="group" aria-label="Mission view">
              {['Regional missions', 'Historical missions'].map((label, index) =>
                <button key={label} className={historical === Boolean(index) ? '' : 'secondary'} aria-pressed={historical === Boolean(index)}
                  onClick={() => { setHistorical(Boolean(index)); setExpandedMissionId(null) }}>{label}</button>)}
            </div>
            {totalHistoricalCount > 5 && (
              <button
                type="button"
                className="secondary compact-btn"
                aria-pressed={showAllHistory}
                onClick={() => setShowAllHistory(v => !v)}
              >
                {showAllHistory ? 'Show recent 5 historical' : `Show all history (${totalHistoricalCount} completed/cancelled)`}
              </button>
            )}
          </div>
          {hiddenHistoricalCount > 0 && (
            <small>Showing {activeCount} active and 5 most recent historical missions ({hiddenHistoricalCount} older archived/cancelled hidden).</small>
          )}
          {awsMessage && <p className={'notice' + (awsMessageWarn ? ' warning' : '')} role="status">{awsMessage}</p>}

          {ordered.length === 0 ? (
            <p className="notice">No missions in this view.</p>
          ) : (
            <div className="mission-progress-grid">
              {ordered.map(mission => {
                const siteRequest = requests.find(r => r.requestId === mission.requestId)
                const deadline = siteRequest?.deliverBy
                const draft = mission.state === 'DRAFT'
                const cancelled = mission.state === 'CANCELLED'
                const { claimed, total, pickedUp, delivered = 0 } = mission.progress
                const unclaimed = total - claimed
                const assignedBlankets = mission.progress.committed
                const siteTotalCommitted = siteRequest ? siteRequest.activeCoverageQuantity + siteRequest.deliveredQuantity : assignedBlankets
                const awaitingVerification = Boolean(draft && mission.siteId && unverifiedSiteIds.includes(mission.siteId))
                const canCancel = !cancelled && claimed === 0
                const expanded = expandedMissionId === mission.missionId
                const statusLabel = phase(mission)

                return (
                  <article key={mission.missionId} className={'mission-card ' + (cancelled ? 'cancelled' : draft ? 'draft' : 'approved')}>
                    <div className="row wrap-actions">
                      <div>
                        <h3>{mission.destination === 'park' ? 'Park · Historical' : mission.destination}</h3>
                        <small>{!cancelled && deadline ? 'Deliver by ' + formatIstTimestamp(new Date(deadline)) : 'No deadline recorded'}</small>
                      </div>
                      <span className={phaseClass(statusLabel)}>
                        {statusLabel}
                      </span>
                    </div>

                    {mission.tasks.filter(t => t.issue).map(t => <p key={t.taskId} className="notice warning">
                      Bag {bagCode(t.bundleId)} · Reported problem · {t.issue} · {formatIstTimestamp(new Date(t.issueAt))}
                    </p>)}
                    {awaitingVerification && (
                      <p className="notice warning">
                        Awaiting field report verification · Verify or reject the latest field observation before approving this draft.
                      </p>
                    )}
                    <p>
                      {cancelled
                        ? (mission.missionCoverageQuantity ? mission.missionCoverageQuantity + ' blankets released' : 'No bags held') + (mission.cancelledAt ? ' · Cancelled ' + formatIstTimestamp(new Date(mission.cancelledAt)) : '')
                        : <><b>This mission: {assignedBlankets} blankets</b> ({total} physical {total === 1 ? 'bag' : 'bags'}){mission.siteId && siteRequest ? ` · All missions for this relief site: ${siteTotalCommitted} blankets` : ''}</>}
                    </p>

                    {!draft && !cancelled && (
                      <small>
                        Bags · {claimed - pickedUp - delivered} claimed at hubs · {pickedUp} collected · {delivered} reported handed off · {unclaimed} unclaimed
                      </small>
                    )}

                    <button type="button" className="compact-btn" aria-expanded={expanded}
                      onClick={() => setExpandedMissionId(expanded ? null : mission.missionId)}>
                      <DetailsLabel expanded={expanded}/>
                    </button>
                    {expanded && <>
                      <div className="explain-box mission-summary">
                        <b>Mission · {mission.missionId.replace(/^mission-/, '').slice(0,8)}</b>
                        <p>{mission.destination} · {statusLabel} · This mission: {assignedBlankets} blankets ({total} physical {total === 1 ? 'bag' : 'bags'})</p>
                        {mission.siteId && siteRequest &&
                          <p>All missions for this relief site: {siteTotalCommitted} blankets (approved site request: {siteRequest.requestedQuantity} blankets)</p>}
                        {['created','approved','cancelled'].map(stage => mission[stage+'At'] &&
                          <small key={stage}>{stage} · {formatIstTimestamp(new Date(mission[stage+'At']))}</small>)}
                        {!cancelled && <h4>{total} separate physical {total===1?'bag':'bags'} · {assignedBlankets} blankets</h4>}
                        {cancelled && <p>All unclaimed bags were released. No pickups remain on this mission.</p>}
                        {mission.tasks.map(task => (
                          <div className="parcel" key={task.taskId}>
                            <div className="custody-detail">
                              <b>Bag {bagCode(task.bundleId)} · {pointArea(task.pointId)} · {task.blankets} blankets</b>
                              {!cancelled && <MissionLabel task={task} point={pointArea(task.pointId)} mission={mission} />}
                              <small>{draft ? 'Proposed destination' : 'To'} {mission.destination} · {task.owner ? (task.ownerName ? `Volunteer: ${task.ownerName}` : 'Volunteer assigned') : 'Unclaimed'} · Last update: {lastUpdate(task)}</small>
                              <ol className="custody-timeline">
                                {buildCustodyTimeline(task, pointArea(task.pointId), mission.destination, draft).map(step => (
                                  <li key={step.key}>
                                    <span>{step.label}</span>
                                    {step.timeLabel && <small>{step.timeLabel}</small>}
                                  </li>
                                ))}
                              </ol>
                            </div>
                            <span className="pill neutral-pill">{plainPickupStep(task, draft)}</span>
                          </div>
                        ))}
                      </div>
                    <div className="row wrap-actions">
                      {draft && !awaitingVerification && (
                        <button type="button" className="compact-btn" disabled={awsBusy} onClick={() => onApproveAwsMission?.(mission)}>
                          Approve mission
                        </button>
                      )}
                      {draft && awaitingVerification && onOpenFieldReports && (
                        <button type="button" className="compact-btn" onClick={() => onOpenFieldReports(mission.siteId)}>
                          Review field report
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
                      {mission.siteId && <button type="button" className="secondary compact-btn" onClick={() => onOpenSite?.(mission.siteId)}>Review site request</button>}
                    </div>
                    </>}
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
                    aria-expanded={expanded}
                    onClick={() => setExpandedMissionId(expanded ? null : mission.id)}
                  >
                    <DetailsLabel expanded={expanded}/> · {mission.blankets} blankets ({pickups.length} pickup{pickups.length === 1 ? '' : 's'} · {unclaimed} unclaimed pickup{unclaimed === 1 ? '' : 's'})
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
                          <b>{pk.blankets} blankets</b> · Status: <b>{pk.deliveredAt ? 'Volunteer-reported handoff' : pk.status}</b>
                          {pk.volunteerName && ` · ${pk.volunteerName}`}
                          {pk.deliveredAt && ` · Handoff reported ${formatIstTimestamp(new Date(pk.deliveredAt))}`}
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
