import { useState } from 'react'
import { Icon } from './Art'
import { missionRequest } from './pickupClient'
import { findSupplies, overview } from './operations'
import { useOperations } from './useOperations'
import { DISTRIBUTION_LOCATIONS } from './locations'
import { missionContext } from './missionContext'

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

export function Missions({ session, reports = [], forecasts = [], now }) {
  const { data, refresh, busy, message, stale } = useOperations(session)
  const [destination, setDestination] = useState('')
  const [quantity, setQuantity] = useState('')
  const [proposal, setProposal] = useState(null)
  const required = Number(quantity)
  const stats = overview(data)
  const metrics = [
    ['box', stats.total, 'Registered blankets'],
    ['layers', stats.free, 'Available blankets'],
    ['check', stats.committed, 'Blankets committed'],
    ['truck', stats.waiting, 'Awaiting volunteers'],
    ['people', stats.claimed, 'Pickups claimed'],
  ]
  const pointName = task => data.inventory.find(point => point.id === task.pointId)?.name
  const locked = busy || stale
  const evidence = missionContext(destination, reports, forecasts, now)
  const disruptions = data.missions.flatMap(mission => mission.state === 'APPROVED'
    ? mission.tasks.filter(task => task.state === 'AVAILABLE' && task.recoveryReason)
      .map(task => ({ mission, task })) : [])

  async function find(event) {
    event.preventDefault()
    setProposal(null)
    const latest = await refresh()
    if (latest) setProposal(findSupplies(latest.options, required))
  }

  async function create() {
    const request = {
      destination: destination.trim(), requirement: required,
      taskIds: proposal.packages.map(task => task.taskId),
    }
    setProposal(null)
    await refresh(async () => {
      await missionRequest(session.token, '', request)
      setDestination('')
      setQuantity('')
    }, 'Supplies reserved. Review the draft under Mission progress and approve it to invite volunteers.')
  }

  function cancel(mission) {
    if (!window.confirm('Cancel ' + mission.destination + '? All its unclaimed packages will return to available inventory. This cannot be undone.')) return
    setProposal(null)
    refresh(() => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/cancel'),
      'Mission cancelled safely. Its unclaimed blankets are available for new missions.')
  }

  function approve(mission) {
    setProposal(null)
    refresh(() => missionRequest(session.token, '/' + encodeURIComponent(mission.missionId) + '/approve'),
      'Mission approved. Volunteers can now claim pickups for ' + mission.destination + '.')
  }

  return <div className="operations">
    <div className="row section-title">
      <h2>Operations overview</h2>
      <button className="secondary" disabled={busy} onClick={() => { setProposal(null); refresh() }}>
        <Icon name="refresh" size={15}/>{busy ? 'Updating…' : 'Refresh'}
      </button>
    </div>
    <div className="card totals-panel">
      {metrics.map(([icon, value, label], i) => <div key={label}>
        <span className={'tile tone' + i % 4}><Icon name={icon}/></span><b>{value}</b><small>{label}</small>
      </div>)}
    </div>
    {stats.free === 0 && stats.committed > 0 && <p className="notice warning" role="status">
      No blankets are free for a new mission. The supplies are committed to existing missions.
      You can cancel a mission that has no volunteer claims or collected packages, or register additional supplies in a future release.
    </p>}
    {disruptions.length > 0 && <section className="recovery-banner" aria-label="Recovery needed">
      <span className="recovery-kicker">Action needed · Volunteer disruption</span>
      <h2>{disruptions.length} pickup{disruptions.length === 1 ? '' : 's'} need replacement volunteers</h2>
      <p>A volunteer reported they could not complete a collection. The packages are still assigned to their approved missions, but are available for another volunteer to claim.</p>
      {disruptions.map(({mission, task}) => <p key={task.bundleId}><b>{mission.destination}</b> · {task.blankets} blankets at {pointName(task)} · {recoveryLabel(task.recoveryReason)}</p>)}
      <p className="recovery-small">No previously collected stock was released. Ask another volunteer to open Available pickups.</p>
    </section>}
    {stats.total > stats.free + stats.committed && <p className="notice">
      {stats.total - stats.free - stats.committed} blankets belong to earlier pickups outside missions.
    </p>}
    <div className="work-columns">
      <section className="card panel">
        <h2>Create mission</h2>
        <p>Where are blankets needed?</p>
        <form onSubmit={find} onChange={() => setProposal(null)}>
          <label>Relief destination
            <input required list="destinations" maxLength={120} placeholder="Choose or enter a shelter"
              value={destination} disabled={busy} onChange={e => setDestination(e.target.value)}/>
          </label>
          <datalist id="destinations">{DISTRIBUTION_LOCATIONS.map(site => <option key={site.id} value={site.name}/>)}</datalist>
          {evidence && <aside className="mission-evidence" aria-label="Winter-relief context">
            <b>Why this site may need attention</b>
            {evidence.unmet === undefined ? <p>{evidence.note}</p> : <>
              <p><b>{evidence.unmet} people reportedly lacking blankets</b> · {evidence.exposure} · {evidence.note}</p>
              <p>{evidence.reasons.filter(reason => reason !== 'Blankets needed').join(' · ')}</p>
              <small>{evidence.weather}</small>
              <small>Fictional field report and demo location; forecast source is Open-Meteo. This does not approve or change a mission.</small>
            </>}
          </aside>}
          <label>Blankets required
            <input type="number" required min="1" max={Number.MAX_SAFE_INTEGER} step="1" inputMode="numeric"
              placeholder="For example, 10" value={quantity} disabled={busy} onChange={e => setQuantity(e.target.value)}/>
          </label>
          <button disabled={locked || !destination.trim() || !Number.isSafeInteger(required) || required < 1}>Find available supplies</button>
        </form>
        {proposal && <div className={'suggestion' + (proposal.shortage ? ' warning' : '')} aria-live="polite">
          {proposal.shortage ? <>
            <b>Short by {proposal.shortage} blankets</b>
            <p>Only {proposal.available} blankets are free. Nothing was reserved.</p>
          </> : <>
            <b>{proposal.total} blankets for {destination.trim()}</b>
            <p>{proposal.excess ? 'Whole packages add ' + proposal.excess + ' extra blankets.' : 'Exact match for your request.'}</p>
            {proposal.packages.map(task => <div className="row parcel" key={task.taskId}>
              <span>{pointName(task)}</span><b>{task.blankets} blankets</b>
            </div>)}
            <p>Each row is one sealed package. Creating a draft reserves these supplies until approval.</p>
            <button disabled={locked} onClick={create}>Create draft mission</button>
          </>}
        </div>}
      </section>
      <section className="card panel">
        <h2>Mission progress</h2>
        <p>Approve a draft to offer its packages to volunteers.</p>
        {message && <p className={'notice' + (stale ? ' warning' : '')} role="status">{message}</p>}
        {!data.missions.length && <div className="empty"><Icon name="truck" size={28}/><b>No missions yet</b>
          <p>Start with a destination and the number of blankets needed.</p></div>}
        {data.missions.slice().reverse().map(mission => {
          const draft = mission.state === 'DRAFT'
          const cancelled = mission.state === 'CANCELLED'
          const { committed, claimed, total, pickedUp } = mission.progress
          const canCancel = !cancelled && claimed === 0
          return <article className="mission" key={mission.missionId}>
            <div className="row"><h3>{mission.destination}</h3>
              <span className={'pill' + (draft ? ' warning' : '')}>{cancelled ? 'Cancelled' : draft ? 'Pending approval' : total && pickedUp === total ? 'Collected' : 'Approved'}</span>
            </div>
            <p>{cancelled ? 'Cancelled · Supplies safely released' : committed + ' blankets committed · ' + mission.requirement + ' requested'}</p>
            {!cancelled && committed > mission.requirement && <p className="mission-excess">{committed - mission.requirement} additional blankets are tied to this mission because the selected packages are indivisible.</p>}
            {!draft && !cancelled && <p>{claimed - pickedUp} claimed · {pickedUp} collected · {total - claimed} awaiting volunteers</p>}
            {mission.tasks.map(task => <div className="parcel" key={task.taskId}>
              <b>{pointName(task)} · {task.blankets} blankets</b>
              <small>{taskStatus(task, draft)}</small>
            </div>)}
            {draft && <button disabled={locked} onClick={() => approve(mission)}>Approve mission</button>}
            {canCancel && <button className="secondary mission-cancel" disabled={locked} onClick={() => cancel(mission)}>Cancel mission and release supplies</button>}
            {!draft && !cancelled && !canCancel && <p className="mission-protected">This mission has volunteer commitments or collected packages. It cannot be cancelled without handling those commitments first.</p>}
          </article>
        })}
      </section>
    </div>
  </div>
}
