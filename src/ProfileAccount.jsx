import { recentActivity } from './workspaceGuide'
import { formatIstTimestamp } from './weather'
import { sessionIdentity, signOut, switchAccount } from './pickupClient'

export function ProfileAccount({ session, assignedCity = null }) {
  const identity = sessionIdentity(session?.token)
  const account = identity?.account
  const readable = account && !/^[0-9a-f-]{32,}$/i.test(account) ? account : null
  const role = session?.role ?? 'Coordinator preview'
  const cityLabel = assignedCity === 'mumbai' ? 'Mumbai' : assignedCity === 'delhi' ? 'Delhi' : 'Not assigned (shared pilot)'
  return <div className="profile-identity">
    <span aria-hidden="true">{role[0]}</span>
    <div><small>{role} · {session?.fixture ? 'Local rehearsal' : session ? 'Signed in' : 'Offline'}</small>
      <h3>{identity?.name || readable || (session?.fixture ? 'Local test session' : session ? 'Account name unavailable' : 'Offline preview')}</h3>
      {identity?.name && readable && readable !== identity.name && <p>{readable}</p>}
      {role === 'Volunteer' && <p>Assigned city: <b>{cityLabel}</b></p>}
      {session && !session.fixture && <>
        <p>Email: {identity?.email || 'Not provided'}</p>
        <p>Phone: {identity?.phone || 'Not provided'}</p>
      </>}
    </div>
  </div>
}

export function AccountControls({ session }) {
  if (session.fixture) return <p>Local rehearsal only. No live account to sign out.</p>
  return <div className="row wrap-actions">
    <button type="button" className="secondary" onClick={switchAccount}>Switch account</button>
    <button type="button" onClick={signOut}>Sign out</button>
  </div>
}

export function ProfileActivity({entries,loading,empty}) {
  const recent = recentActivity(entries)
  return <section className="profile-activity">
    <h3>Recent activity</h3>
    {loading ? <p role="status">{loading}</p> : recent.length ? recent.map(row =>
      <div key={row.key}><b>{row.title}</b><small>{row.detail}</small>
        <small>{row.at ? formatIstTimestamp(new Date(row.at)) : 'Time unavailable'}</small></div>) : <p>{empty}</p>}
  </section>
}
