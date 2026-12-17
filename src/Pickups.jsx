import { useState } from 'react'
import { Icon } from './Art'
import { pickupRequest } from './pickupClient'
import { volunteerTasks } from './operations'
import { useOperations } from './useOperations'

export function Pickups({ session }) {
  const { data, refresh, busy, stale, message } = useOperations(session)
  const { available, mine } = volunteerTasks(data.pickups)
  const [reporting, setReporting] = useState(null)
  const [reason, setReason] = useState('UNAVAILABLE')
  function release(task) {
    refresh(() => pickupRequest(session.token, task, 'release', reason),
      'Pickup released safely. It is available for another volunteer; the coordinator has been notified in their dashboard.')
    setReporting(null)
  }
  function complete(task) {
    if (!window.confirm('Confirm that you physically collected this package? This does NOT confirm delivery to a beneficiary.')) return
    refresh(() => pickupRequest(session.token, task, 'complete'),
      'Collection confirmed. Your coordinator can see that the package was collected.')
  }
  function pickup(task) {
    const point = data.collectionPoints.find(item => item.id === task.pointId)
    return <article className="mission" key={task.claimId || task.assignmentId + ':' + task.taskId}>
      <div className="row"><h3>{task.blankets} blankets</h3>
        {task.mine && <span className="pill">{task.state === 'PICKED_UP' ? 'Collected' : 'Claimed by you'}</span>}
      </div>
      <div className="route">
        <div><small>Collect from</small><b>{point.name}</b></div>
        <div><small>Deliver to</small><b>{task.destination || 'Confirm destination with your coordinator'}</b></div>
      </div>
      {task.recoveryReason && !task.mine && <p className="pickup-recovered">Replacement pickup · A previous volunteer could not complete this task.</p>}
      {!task.mine && task.destination && task.assignmentId && <button disabled={busy || stale}
        onClick={() => refresh(() => pickupRequest(session.token, task),
          'Pickup claimed. You’ll find the collection details under My pickups.')}>Claim pickup</button>}
      {task.mine && task.state === 'CLAIMED' && (!task.claimId || !task.assignmentId) &&
        <p className="pickup-guidance">This earlier claim is protected. Contact your coordinator before proceeding.</p>}
      {task.mine && task.state === 'CLAIMED' && task.claimId && task.assignmentId && <>
        <p className="pickup-guidance">Once you've physically collected the package, confirm collection. If you cannot go, release it so another volunteer can help.</p>
        <button disabled={busy || stale} onClick={() => complete(task)}>Confirm collected from this point</button>
        {reporting !== task.claimId ?
          <button className="secondary pickup-release" disabled={busy || stale} onClick={() => { setReason('UNAVAILABLE'); setReporting(task.claimId) }}>I can't complete this pickup</button> :
          <div className="recovery-form">
            <label>Why do you need to release this pickup?
              <select value={reason} onChange={event => setReason(event.target.value)}>
                <option value="UNAVAILABLE">I'm no longer available</option>
                <option value="DELAYED">I can't collect it on time</option>
                <option value="OTHER">Another problem</option>
              </select>
            </label>
            <p>The package will remain with this mission. Another volunteer will be able to claim it.</p>
            <div className="row"><button className="secondary" onClick={() => setReporting(null)}>Keep pickup</button>
            <button disabled={busy || stale} onClick={() => release(task)}>Release for reassignment</button></div>
          </div>}
      </>}
      {task.mine && task.state === 'PICKED_UP' && <p className="pickup-guidance">Collected from the collection point. Delivery to the destination has not been verified.</p>}
    </article>
  }

  return <div className="operations">
    <div className="row section-title">
      <h2>Collection assignments</h2>
      <button className="secondary" disabled={busy} onClick={() => refresh()}>
        <Icon name="refresh" size={15}/>{busy ? 'Updating…' : 'Refresh'}
      </button>
    </div>
    {message && <p role="status" className={'notice' + (stale ? ' warning' : '')}>{message}</p>}
    <div className="work-columns">
      <section className="card panel">
        <div className="row"><h2>Available pickups</h2><span className="pill">{available.length}</span></div>
        {available.length ? available.map(pickup) : <p>No approved pickups are available. Refresh to check for new assignments.</p>}
      </section>
      <section className="card panel">
        <div className="row"><h2>My pickups</h2><span className="pill">{mine.length}</span></div>
        {mine.length ? mine.map(pickup) : <p>Your claimed pickups will appear here.</p>}
      </section>
    </div>
  </div>
}
