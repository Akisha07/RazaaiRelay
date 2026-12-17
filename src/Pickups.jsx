import { useEffect, useState } from 'react'
import { configured, finishLogin, pickupRequest, signIn, signOut } from './pickupClient'

export function Pickups() {
  const [token, setToken] = useState(null)
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(configured)

  useEffect(() => {
    if (!configured) return
    let active = true
    finishLogin().then(async access => {
      if (!active || !access) return
      setToken(access)
      const result = await pickupRequest(access)
      if (active) setData(result)
    }).catch(() => {
      if (active) setStatus('Could not load pickups. Check sign-in and service configuration.')
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => { active = false }
  }, [])

  async function refresh(taskId) {
    setBusy(true)
    let message = ''
    try {
      if (taskId) {
        try {
          const claim = await pickupRequest(token, taskId)
          message = claim.bundleId + (claim.replay ? ' was already yours.' : ' claimed.')
        } catch (error) {
          if (error.status !== 409) throw error
          message = error.message
        }
      }
      setData(await pickupRequest(token))
      setStatus(message)
    } catch (error) {
      setData(null)
      if ([401, 403].includes(error.status)) {
        setToken(null)
        setStatus('Sign in again to check your claims.')
      } else {
        setStatus(message + ' Current inventory unconfirmed. Refresh before retrying.')
      }
    } finally {
      setBusy(false)
    }
  }

  return <section className="card pickups">
    <div className="row heading">
      <div><h2>Volunteer pickups</h2>
        <p>Separate collection stock. Claims leave the local distribution plan unchanged.</p>
      </div>
      {configured && (token ? <div className="actions">
        <button disabled={busy} onClick={() => refresh()}>Refresh</button>
        <button className="secondary" disabled={busy} onClick={signOut}>Sign out</button>
      </div> : <button disabled={busy} onClick={() => signIn().catch(() => setStatus('Allow session storage to sign in.'))}>Volunteer sign-in</button>)}
    </div>
    <p role="status">{!configured ? 'AWS connection inactive. Configure the pilot at localhost:5173.' :
      busy ? 'Contacting pickup service...' : status || (!token && 'Invite-only pilot. Sign in in a separate tab to keep unsaved local edits.')}</p>
    {data?.collectionPoints.map(point => <article key={point.id}>
      <div className="row"><b>{point.name}</b><span className="pill">{point.available} blankets claimable</span></div>
      {data.pickups.filter(task => task.pointId === point.id).map(task =>
        <div className="row" key={task.taskId}>
          <span>{task.taskId} / {task.bundleId} &middot; {task.blankets} blankets</span>
          {task.state === 'AVAILABLE'
            ? (task.missionState === 'APPROVED'
              ? <button disabled={busy} onClick={() => refresh(task.taskId)}>Claim bundle</button>
              : <b>{task.missionState === 'DRAFT' ? 'Pending mission approval' : 'Unassigned inventory'}</b>)
            : <b>{task.state === 'PICKED_UP' ? 'Picked up' : task.mine ? 'Claimed by you' : 'Claimed'}</b>}
        </div>)}
    </article>)}
  </section>
}
