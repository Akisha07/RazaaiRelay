import { sessionIdentity, signOut, switchAccount } from './pickupClient'

export function ProfileAccount({ session }) {
  const identity = sessionIdentity(session?.token)
  return <>
    <div><small>Account identifier</small><b>{!session ? 'Offline sample' : session.fixture ? 'Local test session' : identity?.account || 'Identifier unavailable'}</b></div>
    {identity?.name && <div><small>Name</small><b>{identity.name}</b></div>}
    {identity?.email && <div><small>Account email</small><b>{identity.email}</b></div>}
    <div><small>Role</small><b>{session?.role ?? 'Coordinator preview'}</b></div>
  </>
}

export function AccountControls({ session }) {
  if (session.fixture) return <p>Local rehearsal only. No live account to sign out.</p>
  return <div className="row wrap-actions">
    <button type="button" className="secondary" onClick={switchAccount}>Switch account</button>
    <button type="button" onClick={signOut}>Sign out</button>
  </div>
}
