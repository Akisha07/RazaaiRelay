import { QRCodeSVG } from 'qrcode.react'
import { bagCode } from './drift'
import './packages.css'

export function PackageLabels({ missions, inventory, close }) {
  const labels = missions.filter(m => m.state === 'APPROVED').flatMap(m =>
    m.tasks.filter(t => t.labelCode && t.state !== 'DELIVERED').map(task => ({ task, destination: m.destination })))
  const base = new URL(window.location.pathname, window.location.origin)
  if (window.location.origin === 'http://127.0.0.1:5186') base.search = '?volunteer'
  return <section className="card panel package-page">
    <div className="label-controls">
      <h2>Package labels</h2>
      <p>Print the permanent bag QR once. If a mission is cancelled and reassigned, scanning this QR fetches the updated destination from AWS, and a replacement 8-character verification code is issued on Missions &amp; Package labels.</p>
      {['localhost', '127.0.0.1'].includes(base.hostname) && <p className="notice warning">Local QR links work only on this computer. Use the printed code in the volunteer view.</p>}
      <div className="row wrap-actions">
        <button className="secondary" onClick={close}>Back to missions</button>
        <button disabled={!labels.length} onClick={() => window.print()}>Print labels</button>
      </div>
      {!labels.length && <p>No approved, undelivered packages with labels. Refresh missions after approval.</p>}
    </div>
    {labels.map(({ task, destination }) => {
      const url = base.href + '#bundle=' + encodeURIComponent(task.bundleId)
      return <article className="bag-label" key={task.taskId}>
        <div>
          <strong>FICTIONAL DEMO · RazaaiRelay</strong>
          <h2>Bag {bagCode(task.bundleId)} · {task.blankets} blankets</h2>
          <p>From <b>{inventory.find(p => p.id === task.pointId)?.name}</b></p>
          <p>Current destination <b>{destination}</b></p>
          <p>Verification code (changes if reassigned) <b className="label-code">{task.labelCode}</b></p>
        </div>
        <a href={url} target="_blank" rel="noreferrer" aria-label={'Open physical package view for bag ' + bagCode(task.bundleId)}>
          <QRCodeSVG value={url} size={138} level="M" marginSize={4} />
        </a>
      </article>
    })}
  </section>
}
