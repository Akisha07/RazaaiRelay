import { useState } from 'react'
import { createPortal } from 'react-dom'
import { flushSync } from 'react-dom'
import { QRCodeSVG } from 'qrcode.react'
import { bagCode } from './drift'
import './packages.css'

function packageUrl(id) {
  const base = new URL('/', window.location.origin)
  if (/^http:\/\/127\.0\.0\.1:518[67]$/.test(base.origin)) base.search = '?volunteer'
  return base.href + '#bundle=' + encodeURIComponent(id)
}

export function MissionLabel({ task, point, mission }) {
  const [message, setMessage] = useState('')
  const [print, setPrint] = useState(false)
  const url = packageUrl(task.bundleId)
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Link copied')
    } catch { setMessage(url) }
  }
  function printOne() {
    flushSync(() => setPrint(true))
    window.addEventListener('afterprint', () => setPrint(false), { once: true })
    window.print()
  }
  const qr = <QRCodeSVG value={url} size={148} marginSize={4} level="M" />
  return <div className="single-qr">
    {qr}<small>{task.bundleId}</small>
    <div className="row wrap-actions">
      <button className="secondary compact-btn" onClick={copy}>Copy QR link</button>
      <button className="compact-btn" onClick={printOne}>Print this package label</button>
    </div>
    <small>Copies the permanent package link (<code>#bundle=...</code>) so a volunteer loads the current AWS destination after signing in; not independent delivery verification.</small>
    {message && <small role="status">{message}</small>}
    {print && createPortal(<article className="bag-label single-print">
      <div><strong>FICTIONAL DEMO · {mission?.state ?? 'FREE AT HUB'}</strong>
        <h2>Bag {bagCode(task.bundleId)} · {task.blankets} blankets</h2>
        <p>From {point}</p>{mission ? <p>{mission.state === 'DRAFT' ? 'Proposed' : 'Assigned'} destination · {mission.destination}</p> : <p>Unassigned · Check the current mission before collection</p>}
        <b>{task.bundleId}</b></div>{qr}
    </article>, document.body)}
  </div>
}

export function PackageLabels({ missions, inventory, close }) {
  const labels = missions.filter(m => m.state === 'APPROVED').flatMap(m =>
    m.tasks.filter(t => t.labelCode && t.state !== 'DELIVERED').map(task => ({ task, destination: m.destination })))
  return <section className="card panel package-page">
    <div className="label-controls">
      <h2>Package labels</h2>
      <p>Scan the permanent QR at collection. After reassignment keep the QR and update the printed destination.</p>
      {['localhost', '127.0.0.1'].includes(window.location.hostname) && <p className="notice warning">Local QR links work only on this computer. Use the printed bag ID in the volunteer view.</p>}
      <div className="row wrap-actions">
        <button className="secondary" onClick={close}>Back to missions</button>
        <button disabled={!labels.length} onClick={() => window.print()}>Print labels</button>
      </div>
      {!labels.length && <p>No approved, undelivered packages with labels. Refresh missions after approval.</p>}
    </div>
    {labels.map(({ task, destination }) => {
      const url = packageUrl(task.bundleId)
      return <article className="bag-label" key={task.taskId}>
        <div>
          <strong>FICTIONAL DEMO · RazaaiRelay</strong>
          <h2>Bag {bagCode(task.bundleId)} · {task.blankets} blankets</h2>
          <p>From <b>{inventory.find(p => p.id === task.pointId)?.name}</b></p>
          <p>Current destination <b>{destination}</b></p>
          <p>Permanent bag ID <b className="label-code">{task.bundleId}</b></p>
        </div>
        <a href={url} target="_blank" rel="noreferrer" aria-label={'Open physical package view for bag ' + bagCode(task.bundleId)}>
          <QRCodeSVG value={url} size={138} level="M" marginSize={4} />
        </a>
      </article>
    })}
  </section>
}
