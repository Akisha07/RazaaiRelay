import { useEffect, useState } from 'react'
import { configured, finishLogin, missionRequest, signIn, signOut } from './pickupClient'

const emptyDraft = { destination: '', requirement: '', tasks: [] }

function taskLabel(option, inventory) {
  const point = inventory.find(entry => entry.id === option.pointId)
  return option.taskId + ' · ' + option.blankets + ' blankets · ' + (point ? point.name : option.pointId)
}

function missionTaskLabel(task, phase) {
  if (task.state === 'PICKED_UP') return 'Picked up' + (task.owner ? ' · ' + task.owner : '')
  if (task.state === 'CLAIMED') return 'Claimed' + (task.owner ? ' · ' + task.owner : '')
  return phase === 'APPROVED' ? 'Awaiting volunteer' : 'Pending mission approval'
}

export function Missions() {
  const [token, setToken] = useState(null)
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(configured)
  const [denied, setDenied] = useState(false)
  const [draft, setDraft] = useState(emptyDraft)

  useEffect(() => {
    if (!configured) return
    let active = true
    finishLogin().then(async access => {
      if (!active || !access) return
      setToken(access)
      try {
        const result = await missionRequest(access)
        if (active) {
          setData(result)
          setDenied(false)
        }
      } catch (error) {
        if (!active) return
        if (error.status === 403) {
          setDenied(true)
        } else {
          setStatus(error.status === 401 ? 'Sign in again to manage missions.'
            : 'Could not load missions. Check sign-in and service configuration.')
        }
      }
    }).catch(() => {
      if (active) setStatus('Could not load missions. Check sign-in and service configuration.')
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => { active = false }
  }, [])

  async function refresh() {
    setBusy(true)
    try {
      setData(await missionRequest(token))
      setDenied(false)
      setStatus('')
    } catch (error) {
      if (error.status === 403) {
        setDenied(true)
        setData(null)
      } else if ([401, 403].includes(error.status)) {
        setToken(null)
        setStatus('Sign in again to manage missions.')
      } else {
        setStatus(error.message + ' Refresh before retrying.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function create(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await missionRequest(token, '', {
        destination: draft.destination.trim(),
        requirement: Number(draft.requirement),
        taskIds: draft.tasks,
      })
      setDraft(emptyDraft)
      // refresh() clears stale status, so confirm afterwards.
      await refresh()
      setStatus('Mission created as a draft. Its bundles are reserved until you approve it.')
    } catch (error) {
      setStatus(error.message)
      setBusy(false)
    }
  }

  async function approve(missionId) {
    setBusy(true)
    try {
      await missionRequest(token, '/' + encodeURIComponent(missionId) + '/approve')
      await refresh()
      setStatus('Mission approved. Its pickup tasks are now claimable by volunteers.')
    } catch (error) {
      setStatus(error.message)
      setBusy(false)
    }
  }

  function toggleTask(taskId) {
    setDraft(current => ({
      ...current,
      tasks: current.tasks.includes(taskId)
        ? current.tasks.filter(id => id !== taskId)
        : [...current.tasks, taskId],
    }))
  }

  const inventory = data?.inventory ?? []
  const options = data?.options ?? []
  const missions = data?.missions ?? []
  const selectedBlankets = options
    .filter(option => draft.tasks.includes(option.taskId))
    .reduce((sum, option) => sum + option.blankets, 0)
  const requirement = Number(draft.requirement)
  const ready = Boolean(token) && !denied && draft.destination.trim() &&
    Number.isSafeInteger(requirement) && requirement > 0 && draft.tasks.length > 0

  return <section className="card missions">
    <div className="row heading">
      <div><h2>Relief missions</h2>
        <p>Authoritative DynamoDB inventory. Only an approved mission releases its pickup tasks to volunteers.</p>
      </div>
      {configured && (token ? <div className="actions">
        <button disabled={busy} onClick={refresh}>Refresh</button>
        <button className="secondary" disabled={busy} onClick={signOut}>Sign out</button>
      </div> : <button disabled={busy}
        onClick={() => signIn().catch(() => setStatus('Allow session storage to sign in.'))}>Coordinator sign-in</button>)}
    </div>
    <p role="status">{!configured ? 'AWS mission planning inactive. Configure the pilot at localhost:5173.' :
      busy ? 'Contacting mission service...' :
      status || (denied ? 'This account is not a coordinator. Sign in with a coordinator account.' :
        !token && 'Invite-only pilot. Sign in with a coordinator account in a separate tab.')}</p>

    {data && !denied && <>
      <div className="grid labels mission-grid">
        <span>Collection point</span><span>Total</span><span>Free</span><span>Draft</span>
        <span>Approved</span><span>Claimed</span><span>Picked up</span>
      </div>
      {inventory.map(point => <div className="grid mission-grid" key={point.id}>
        <span>{point.name}</span>
        <div><small>Total</small>{point.total}</div>
        <div><small>Free</small>{point.available}</div>
        <div><small>Draft</small>{point.reserved}</div>
        <div><small>Approved</small>{point.approved}</div>
        <div><small>Claimed</small>{point.claimed}</div>
        <div><small>Picked up</small>{point.pickedUp}</div>
      </div>)}
      <p className="note mission-note">Stock counted from DynamoDB: free + draft + approved + claimed + picked up equals total.</p>

      <form onSubmit={create}>
        <h3>New relief mission</h3>
        <div className="form-row">
          <label>Destination
            <input type="text" value={draft.destination} maxLength={120} placeholder="Shelter or distribution site"
              onChange={event => setDraft(current => ({ ...current, destination: event.target.value }))}/>
          </label>
          <label>Blanket requirement
            <input type="number" min={1} step={1} value={draft.requirement} placeholder="e.g. 10"
              onChange={event => setDraft(current => ({ ...current, requirement: event.target.value }))}/>
          </label>
        </div>
        <fieldset>
          <legend>Pickup tasks · selected {selectedBlankets} blankets
            {draft.tasks.length > 0 && selectedBlankets < requirement ? ' (below requirement)' : ''}</legend>
          <div className="task-list">
            {options.map(option => {
              const committable = option.state === 'AVAILABLE' && !option.missionState
              return <label className={'task' + (committable ? '' : ' off')} key={option.taskId}>
                <input type="checkbox" disabled={!committable} checked={draft.tasks.includes(option.taskId)}
                  onChange={() => toggleTask(option.taskId)}/>
                {taskLabel(option, inventory)}
                {!committable && <small>{option.missionState === 'DRAFT' ? 'reserved' : option.state === 'AVAILABLE' ? 'approved' : option.state.toLowerCase()}</small>}
              </label>
            })}
          </div>
        </fieldset>
        <div className="actions">
          <button type="submit" disabled={!ready || busy}>Create draft mission</button>
        </div>
      </form>

      <div className="mission-list">
        {missions.length === 0 && <p className="note mission-note">No missions yet. Create a draft, then approve it to release its tasks.</p>}
        {missions.map(mission => <article key={mission.missionId}>
          <div className="row">
            <b>{mission.destination}</b>
            <span className="pill">{mission.state === 'APPROVED' ? 'Approved' : 'Awaiting approval'}</span>
          </div>
          <div className="row">
            <span>{mission.missionId}</span>
            <span>Requires {mission.requirement} · committed {mission.progress.committed} blankets</span>
            {mission.state === 'DRAFT'
              ? <button disabled={busy} onClick={() => approve(mission.missionId)}>Approve mission</button>
              : <span className="pill">Claims {mission.progress.claimed}/{mission.progress.total} · picked up {mission.progress.pickedUp}</span>}
          </div>
          <div className="row">
            <span>Created by {mission.createdBy}{mission.approvedBy ? ' · approved by ' + mission.approvedBy : ''}</span>
          </div>
          {mission.tasks.map(task => <div className="row task" key={task.taskId}>
            <span>{task.taskId} / {task.bundleId} · {task.blankets} blankets</span>
            <b>{missionTaskLabel(task, mission.state)}</b>
          </div>)}
        </article>)}
      </div>
    </>}
  </section>
}
