import { QRCodeCanvas } from 'qrcode.react'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { CoordinatorShell, VolunteerShell } from '../src/App'
import { createInitialDemoState } from '../src/reliefDomain'
import { loadWorkspace } from '../src/pickupClient'

export function Rehearsal({ session }) {
  const [data, setData] = useState(createInitialDemoState)
  const [sensors, setSensors] = useState(null)
  const bags = session.data.pickups?.filter(t => t.mine && t.state === 'CLAIMED' && t.bundleId.startsWith('field-bag-')) ?? []
  function simulate(task) {
    // Only this loopback-only Vite entry point uses synthetic sensors.
    // Exercise the normal video decoder and POST paths against /fixture.
    const site = session.data.places.sites.find(s => s.id === task.siteId)
    setSensors(task)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => {
        const canvas = document.querySelector('#test-frame')
        const stream = canvas.captureStream(5)
        const ctx = canvas.getContext('2d')
        const timer = setInterval(() => {
          if (!stream.active) return clearInterval(timer)
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, 2, 2)
        }, 200)
        return stream
      },
    } })
    if (site) Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: success => success({ timestamp: Date.now(),
        coords: { latitude: site.latitude, longitude: site.longitude, accuracy: 10 } }),
    } })
  }
  return <>
    <div className="notice">Local fixture · Memory only · Simulated roles · <a href="/">Coordinator</a> / <a href="/?volunteer">Volunteer</a></div>
    {sensors ? <div className="notice">Simulated QR video and location · {sensors.bundleId} · Reload to stop
      <QRCodeCanvas id="test-frame" hidden value={location.origin + '/?volunteer#bundle=' + sensors.bundleId} level="M" marginSize={4} size={444} />
    </div> : bags.map(t => <button key={t.taskId} onClick={() => simulate(t)}>Simulate sensors for {t.bundleId}</button>)}
    {session.role === 'Volunteer' ? <VolunteerShell session={session} /> :
      <CoordinatorShell session={session} demoState={data} setDemoState={setData} onResetDemo={() => location.reload()} />}
  </>
}

async function start() {
  if (!['http://127.0.0.1:5186', 'http://127.0.0.1:5187'].includes(location.origin)) return
  const token = location.search === '?volunteer' ? 'volunteer' : 'coordinator'
  const session = { fixture: true, token, ...await loadWorkspace(token), onExpired: () => location.reload() }
  createRoot(document.getElementById('root')).render(<Rehearsal session={session} />)
}
start()
