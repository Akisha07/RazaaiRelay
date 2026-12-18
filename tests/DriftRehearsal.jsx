import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { CoordinatorShell, VolunteerShell } from '../src/App'
import { createInitialDemoState } from '../src/reliefDomain'
import { loadWorkspace } from '../src/pickupClient'

export function Rehearsal({ session }) {
  const [data, setData] = useState(createInitialDemoState)
  return <>
    <div className="notice">Local fixture · Memory only · Simulated roles · <a href="/">Coordinator</a> / <a href="/?volunteer">Volunteer</a></div>
    {session.role === 'Volunteer' ? <VolunteerShell session={session} /> :
      <CoordinatorShell session={session} demoState={data} setDemoState={setData} onResetDemo={() => location.reload()} />}
  </>
}

async function start() {
  if (!['http://127.0.0.1:5186', 'http://127.0.0.1:5187'].includes(location.origin)) return
  const token = location.search === '?volunteer' ? 'volunteer' : 'coordinator'
  const session = { token, ...await loadWorkspace(token), onExpired: () => location.reload() }
  createRoot(document.getElementById('root')).render(<Rehearsal session={session} />)
}
start()
