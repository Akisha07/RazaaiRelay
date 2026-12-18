import { useEffect, useState } from 'react'
import { Icon } from './Art'
import { missionRequest, reliefRequest } from './pickupClient'
import {
  buildCreateRequestPayload,
  buildLinkedMissionPayload,
  eligibleBundles,
  formatLinkedMissionConflict,
  overview,
} from './operations'
import { ReliefRequestsPanel } from './ReliefRequestsPanel'

const recoveryReasonLabels = {
  UNAVAILABLE: 'Volunteer unavailable',
  DELAYED: 'Timing problem',
  OTHER: 'Another problem',
}

function recoveryLabel(reason) {
  return recoveryReasonLabels[reason] ?? 'Volunteer disruption'
}

function taskStatus(task, draft) {
  if (task.state === 'PICKED_UP') return 'Collected'
  if (task.state === 'CLAIMED') return 'Claimed by volunteer'
  if (task.recoveryReason && !draft) return 'Needs replacement volunteer · ' + recoveryLabel(task.recoveryReason)
  return draft ? 'Pending approval' : 'Ready for volunteer pickup'
}

function upsertSiteRequest(items, siteId, fetched) {
  const withoutSite = items.filter(item => item.siteId !== siteId)
  return [...withoutSite, ...fetched]
}

export function Missions({ session, forecasts = [], weatherStatus = 'loading', now, onOpenWeather }) {
  const [data, setData] = useState(session.data)
  const [requestsState, setRequestsState] = useState({ status: 'loading', items: [], error: '' })
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [message, setMessage] = useState('')
  const [messageWarning, setMessageWarning] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    reliefRequest(session.token, { signal: controller.signal }).then(
      res => {
        if (!active) return
        setRequestsState({ status: 'ready', items: res.requests ?? [], error: '' })
      },
      error => {
        if (!active || controller.signal.aborted) return
        if ([401, 403].includes(error.status)) {
          session.onExpired()
          return
        }
        setRequestsState({
          status: error.status === 404 || error.status === 503 ? 'unavailable' : 'error',
          items: [],
          error: error.message || 'Could not load relief requests.',
        })
      },
    )
    return () => {
      active = false
      controller.abort()
    }
  }, [session])

  async function syncCoordinatorState({ siteId } = {}) {
    const [missionsRes, requestsRes] = await Promise.allSettled([
      missionRequest(session.token),
      siteId ? reliefRequest(session.token, { siteId }) : reliefRequest(session.token),
    ])

    let nextData = data
    let nextRequests = requestsState.items
    let expired = false
    let missionsFailed = false

    for (const res of [missionsRes, requestsRes]) {
      if (res.status === 'rejected' && [401, 403].includes(res.reason?.status)) {
        expired = true
      }
    }
    if (expired) {
      session.onExpired()
      return { expired: true, data: nextData, requests: nextRequests, missionsFailed: true }
    }

    if (missionsRes.status === 'fulfilled') {
      nextData = missionsRes.value
      setData(nextData)
      setStale(false)
    } else {
      missionsFailed = true
      setStale(true)
    }

    if (requestsRes.status === 'fulfilled') {
      const fetched = requestsRes.value.requests ?? []
      nextRequests = siteId ? upsertSiteRequest(requestsState.items, siteId, fetched) : fetched
      setRequestsState({ status: 'ready', items: nextRequests, error: '' })
    } else {
      const err = requestsRes.reason
      setRequestsState(prev => ({
        status: err?.status === 404 || err?.status === 503 ? 'unavailable' : 'error',
        items: prev.items,
        error: err?.message || 'Could not refresh relief requests.',
      }))
    }

    return { expired: false, data: nextData, requests: nextRequests, missionsFailed }
  }

  async function handleManualRefresh() {
    if (busy) return
    setBusy(true)
    setMessage('')
    setMessageWarning(false)
    try {
      const res = await syncCoordinatorState()
      if (!res.expired && res.missionsFailed) {
        setMessage('Mission list may be outdated. Refresh before continuing.')
        setMessageWarning(true)
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleSelectSite(siteId) {
    if (busy || requestsState.status !== 'ready') return
    setBusy(true)
    try {
      await syncCoordinatorState({ siteId })
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateRequest({ siteId, requestedQuantity, clientRequestId }) {
    if (busy) return null
    setBusy(true)
    setMessage('')
    setMessageWarning(false)
    try {
      const res = await reliefRequest(session.token, {
        body: buildCreateRequestPayload({ siteId, requestedQuantity, clientRequestId }),
      })
      await syncCoordinatorState()
      return {
        ok: true,
        message: res.replay
          ? 'Confirmed existing relief request (idempotent retry).'
          : 'Relief request created and saved.',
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
          setRequestsState(prev => ({
            status: 'ready',
            items: upsertSiteRequest(prev.items, siteId, check.requests ?? []),
            error: '',
          }))
          if (persisted) {
            return { ok: true, message: 'Verified: the relief request was saved on the server.' }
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
          message: (error.message || 'Relief request state could not be confirmed.') +
            ' Use "Retry same request" to safely confirm without creating duplicates.',
        }
      }
      await syncCoordinatorState()
      return {
        ok: false,
        uncertain: false,
        message: error.message || 'Could not create relief request.',
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateLinkedMission({ request, selectedTaskIds }) {
    if (busy) return null
    setBusy(true)
    setMessage('')
    setMessageWarning(false)
    try {
      const payload = buildLinkedMissionPayload({ request, selectedTaskIds })
      await missionRequest(session.token, '', payload, 'POST')
      const synced = await syncCoordinatorState()
      if (synced.expired) return null
      setMessage('Draft mission created and linked to request. Approve it under Mission progress to release pickups.')
      setMessageWarning(false)
      return {
        ok: true,
        message: 'Linked draft mission created. Review and approve it under Mission progress to invite volunteers.',
      }
    } catch (error) {
      if ([401, 403].includes(error.status)) {
        session.onExpired()
        return null
      }
      // Never automatically retry POST /missions after an uncertain response.
      const synced = await syncCoordinatorState()
      if (synced.expired) return null
      if (error.status === 409) {
        const refreshedRequest = synced.requests.find(item => item.siteId === request.siteId) ?? null
        const refreshedBundles = eligibleBundles(synced.data?.options)
        const notice = formatLinkedMissionConflict(error, refreshedRequest, refreshedBundles)
        setMessage(notice)
        setMessageWarning(true)
        return { ok: false, uncertain: false, message: notice }
      }
      const uncertainNotice = (error.message || 'Mission creation could not be confirmed.') +
        ' No automatic retry was sent. Review Mission progress and request coverage before acting.'
      setMessage(uncertainNotice)
      setMessageWarning(true)
      return { ok: false, uncertain: true, message: uncertainNotice }
    } finally {
      setBusy(false)
    }
  }

  async function mutateMission(write, successText) {
    if (busy) return
    setBusy(true)
    let notice
    let warn = false
    try {
      try {
        await write()
        notice = successText
      } catch (error) {
        if ([401, 403].includes(error.status)) {
          session.onExpired()
          return
        }
        warn = true
        notice = error.status === 409
          ? (error.message || 'Supplies or mission status changed. Review the latest inventory and progress.')
          : (error.message || 'We couldn’t confirm the change. Check the list before trying again.')
      }
      const synced = await syncCoordinatorState()
      if (synced.expired) return
      if (synced.missionsFailed) {
        warn = true
        notice = (notice ? notice + ' ' : '') + 'The list may be outdated. Refresh before continuing.'
      }
      setMessage(notice)
      setMessageWarning(warn)
    } finally {
      setBusy(false)
    }
  }

  function cancel(mission) {
    if (!window.confirm('Cancel ' + mission.destination + '? All its unclaimed packages will return to available inventory. This cannot be undone.')) return
    mutateMission(
      () => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/cancel', undefined, 'POST'),
      'Mission cancelled safely. Its unclaimed blankets are available and request coverage has been updated.',
    )
  }

  function approve(mission) {
    mutateMission(
      () => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/approve', undefined, 'POST'),
      'Mission approved. Volunteers can now claim pickups for ' + mission.destination + '.',
    )
  }

  const stats = overview(data)
  const bundles = eligibleBundles(data.options)
  const metrics = [
    ['box', stats.total, 'Registered blankets'],
    ['layers', stats.free, 'Available blankets'],
    ['check', stats.committed, 'Blankets committed'],
    ['truck', stats.waiting, 'Awaiting volunteers'],
    ['people', stats.claimed, 'Pickups claimed'],
  ]
  const pointName = task => data.inventory.find(point => point.id === task.pointId)?.name ?? task.pointId
  const locked = busy || stale
  const disruptions = data.missions.flatMap(mission => mission.state === 'APPROVED'
    ? mission.tasks.filter(task => task.state === 'AVAILABLE' && task.recoveryReason)
      .map(task => ({ mission, task })) : [])

  return (
    <div className="operations">
      <div className="row section-title">
        <h2>Operations overview</h2>
        <button className="secondary" disabled={busy} onClick={handleManualRefresh}>
          <Icon name="refresh" size={15} />{busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>

      <div className="card totals-panel">
        {metrics.map(([icon, value, label], i) => (
          <div key={label}>
            <span className={'tile tone' + i % 4}><Icon name={icon} /></span>
            <b>{value}</b>
            <small>{label}</small>
          </div>
        ))}
      </div>

      {stats.free === 0 && stats.committed > 0 && (
        <p className="notice warning" role="status">
          No blankets are free for a new mission. All physical bundles are committed to existing missions. Cancel an unclaimed mission below to release supplies.
        </p>
      )}

      {disruptions.length > 0 && (
        <section className="recovery-banner" aria-label="Recovery needed">
          <span className="recovery-kicker">Action needed · Volunteer disruption</span>
          <h2>{disruptions.length} pickup{disruptions.length === 1 ? '' : 's'} need replacement volunteers</h2>
          <p>A volunteer reported they could not complete a collection. The packages remain assigned to their approved missions and are available for another volunteer to claim.</p>
          {disruptions.map(({ mission, task }) => (
            <p key={task.bundleId}>
              <b>{mission.destination}</b> · {task.blankets} blankets at {pointName(task)} · {recoveryLabel(task.recoveryReason)}
            </p>
          ))}
          <p className="recovery-small">No previously collected stock was released. Ask another volunteer to open Available pickups.</p>
        </section>
      )}

      {stats.total > stats.free + stats.committed && (
        <p className="notice">
          {stats.total - stats.free - stats.committed} blankets belong to earlier pickups outside missions.
        </p>
      )}

      <ReliefRequestsPanel
        requestsState={requestsState}
        bundles={bundles}
        inventory={data.inventory}
        forecasts={forecasts}
        weatherStatus={weatherStatus}
        now={now}
        busy={busy}
        stale={stale}
        onSelectSite={handleSelectSite}
        onCreateRequest={handleCreateRequest}
        onCreateLinkedMission={handleCreateLinkedMission}
        onRefresh={handleManualRefresh}
        onOpenWeather={onOpenWeather}
      />

      <section className="card panel mission-progress-card">
        <div className="row section-title">
          <div>
            <h2>Mission progress</h2>
            <p>Review draft missions, approve them to release pickups to volunteers, or cancel unclaimed missions.</p>
          </div>
          <span className="pill">{data.missions.length} mission{data.missions.length === 1 ? '' : 's'}</span>
        </div>

        {message && (
          <p className={'notice' + (stale || messageWarning ? ' warning' : '')} role="status">{message}</p>
        )}

        {!data.missions.length && (
          <div className="empty">
            <Icon name="truck" size={28} />
            <b>No missions yet</b>
            <p>Select an open relief request above to reserve available bundles into a draft mission.</p>
          </div>
        )}

        <div className="mission-progress-grid">
          {data.missions.slice().reverse().map(mission => {
            const draft = mission.state === 'DRAFT'
            const cancelled = mission.state === 'CANCELLED'
            const { committed, claimed, total, pickedUp } = mission.progress
            const canCancel = !cancelled && claimed === 0
            return (
              <article className="mission" key={mission.missionId}>
                <div className="row">
                  <div>
                    <h3>{mission.destination}</h3>
                    <small>
                      {mission.requestId
                        ? `Linked request ${mission.requestId} · ${mission.missionCoverageQuantity} blankets`
                        : 'Legacy unlinked mission'}
                    </small>
                  </div>
                  <span className={'pill' + (draft ? ' warning' : '')}>
                    {cancelled ? 'Cancelled' : draft ? 'Pending approval' : total && pickedUp === total ? 'Collected' : 'Approved'}
                  </span>
                </div>

                <p>{cancelled ? 'Cancelled · Supplies safely released' : committed + ' blankets committed · ' + mission.requirement + ' requested'}</p>
                {!cancelled && committed > mission.requirement && (
                  <p className="mission-excess">
                    {committed - mission.requirement} additional blankets are tied to this mission because the selected packages are indivisible.
                  </p>
                )}
                {!draft && !cancelled && (
                  <p>{claimed - pickedUp} claimed · {pickedUp} collected · {total - claimed} awaiting volunteers</p>
                )}

                {mission.tasks.map(task => (
                  <div className="parcel" key={task.taskId}>
                    <b>{pointName(task)} · {task.blankets} blankets</b>
                    <small>{taskStatus(task, draft)}</small>
                  </div>
                ))}

                {draft && <button disabled={locked} onClick={() => approve(mission)}>Approve mission</button>}
                {canCancel && (
                  <button className="secondary mission-cancel" disabled={locked} onClick={() => cancel(mission)}>
                    Cancel mission and release supplies
                  </button>
                )}
                {!draft && !cancelled && !canCancel && (
                  <p className="mission-protected">
                    This mission has volunteer commitments or collected packages. It cannot be cancelled without handling those commitments first.
                  </p>
                )}
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}
