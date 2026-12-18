import { useState, useRef } from 'react'
import { mergeConfiguredPlaces, getReliefSite } from './geography'
import { EXPOSURE_OPTIONS, validateObservationDraft } from './reliefDomain'
import { adjustment, bagCode, drift } from './drift'
import { fieldRequest } from './pickupClient'

const labels = { band0to5: '0–5', band6to17: '6–17', band18to59: '18–59', band60plus: '60+', notRecorded: 'Not recorded' }

export function ObservationForm({ places, token, onExpired, siteId, onSaved, onCancel }) {
  const [unknown, setUnknown] = useState(true)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [subtotal, setSubtotal] = useState(0)
  const [total, setTotal] = useState('')
  const pending = useRef(null)
  function countAges(e) {
    const fields = new FormData(e.currentTarget)
    setSubtotal(Object.keys(labels).reduce((n, k) => n + Number(fields.get(k)), 0))
    setTotal(fields.get('total'))
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const values = Object.fromEntries(new FormData(form))
    const ageBands = { unknown }
    if (!unknown) for (const key of Object.keys(labels)) ageBands[key] = Number(values[key])
    const body = { action: 'observe', siteId: siteId || values.site, peopleLacking: Number(values.total),
      notes: values.notes, exposure: values.exposure, ageBands }
    const problem = validateObservationDraft(body)
    if (problem) return setMessage(problem)
    const signature = JSON.stringify(body)
    if (pending.current?.signature !== signature) pending.current = { signature, id: crypto.randomUUID() }
    setBusy(true)
    setMessage('')
    try {
      await fieldRequest(token, { ...body, clientRequestId: pending.current.id })
      pending.current = null
      form.reset()
      setTotal('')
      setSubtotal(0)
      setUnknown(true)
      setMessage('Report saved. Awaiting coordinator verification.')
      await onSaved?.()
    } catch (err) {
      if (err.status === 401 && onExpired) return onExpired(err.status)
      setMessage(err.message + ' Retry unchanged to avoid duplicates.')
    } finally { setBusy(false) }
  }
  return <form className="inline-subform field-entry" onChange={countAges} onSubmit={submit}>
    <fieldset disabled={busy}>
    <h3>Report blanket needs</h3>
    <small>DEMO · Fictional locations. Use group counts only.</small>
    {!siteId && <label>Relief site<select name="site" required defaultValue="">
      <option value="">Choose site</option>
      {mergeConfiguredPlaces(places).sites.map(s => <option key={s.id} value={s.id}>{s.city} · {s.displayName}</option>)}
    </select></label>}
    <div className="form-row-2">
      <label>People lacking blankets<input name="total" type="number" min="0" max="100000" required /></label>
      <label>Shelter exposure<select name="exposure" required defaultValue="">
        <option value="">Choose exposure</option>{EXPOSURE_OPTIONS.map(x => <option key={x}>{x}</option>)}
      </select></label>
    </div>
    <h4>Age breakdown</h4>
    <label className="checkbox-inline"><input type="checkbox" checked={unknown} onChange={e => setUnknown(e.target.checked)} />Not recorded (uncheck to add ages)</label>
    {!unknown && <div className="age-input-grid">{Object.entries(labels).map(([k, label]) =>
      <label key={k}>{label}<input name={k} type="number" min="0" defaultValue="0" required /></label>)}</div>}
    {!unknown && <p aria-live="polite" className={subtotal === Number(total) ? 'notice' : 'notice warning'}>
      Age subtotal {subtotal} of {total || 0}. {subtotal !== Number(total) && 'Include everyone once, including people whose age was not recorded.'}
    </p>}
    <label>Notes (omit personal details)<input name="notes" maxLength={500} /></label>
    </fieldset>
    {message && <p className="notice" role="status">{message}</p>}
    <div className="row wrap-actions">
      <button disabled={busy}>{busy ? 'Saving…' : 'Save field report'}</button>
      {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button>}
    </div>
  </form>
}

const bags = tasks => tasks.map(t => bagCode(t.bundleId) + ' (' + t.blankets + ')').join(' + ')

export function DriftPanel({ request, retained, history, data, requests, busy, save, freshness, openSite, sites }) {
  const [latest, prior] = history
  const change = drift(request, latest)
  const [input, setInput] = useState(String(retained ? request.requestedQuantity : change?.target ?? request.requestedQuantity))
  const currentDeadline = request.deliverBy
    ? new Date(Date.parse(request.deliverBy) + 330 * 60000).toISOString().slice(0, 16) : ''
  const [deadline, setDeadline] = useState(currentDeadline)
  const [keeping, setKeeping] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const target = input === '' ? NaN : Number(input)
  const plan = adjustment(request, data, target, requests)
  const uncertain = latest && (latest.beforeHandoff || latest.verification !== 'Verified' || freshness.bucket !== 'Fresh')
  const changed = target !== request.requestedQuantity || Boolean(deadline && deadline !== currentDeadline)
  const lockedMissions = plan.active.filter(m => m.tasks.some(t => t.state !== 'AVAILABLE'))
  const protectedTasks = lockedMissions.flatMap(m => m.tasks)
  const reassignableTasks = plan.active.filter(m => m.tasks.every(t => t.state === 'AVAILABLE')).flatMap(m => m.tasks)
  const taskLabel = t => bagCode(t.bundleId) + ' (' + t.blankets + ' · ' + ({ DELIVERED: 'handoff reported', PICKED_UP: 'collected', CLAIMED: 'claimed', AVAILABLE: 'co-locked in mission' })[t.state] + ')'
  const nextStepSummary = plan.error
    ? plan.error
    : plan.ids?.length
      ? 'Step 1: Approve revision to cancel ' + plan.ids.length + ' whole mission(s) and return ' + bags(plan.released) + ' to free stock. ' +
        (plan.rebook?.total > 0
          ? 'Step 2: Reserve ' + bags(plan.rebook.bundles) + ' under Plan a mission and approve the draft separately.'
          : plan.options?.length > 0
            ? 'Step 2: Open ' + (getReliefSite(plan.options[0].siteId, sites)?.name ?? plan.options[0].siteId) + ' to create and approve a replacement mission.'
            : 'No partial single-bag reroute happens automatically.')
      : changed
        ? 'Approve request update (' + request.requestedQuantity + ' → ' + target + ' blankets). Existing active missions stay intact.'
        : 'Current missions align with outstanding need; no reallocation required.'
  function approve() {
    save({ ...(deadline && deadline !== currentDeadline && { deliverBy: new Date(deadline + '+05:30').toISOString() }),
      action: 'revise', requestId: request.requestId, expectedRequestVersion: request.version,
      observationId: latest?.id ?? null, requestedQuantity: target, cancelMissionIds: plan.ids })
  }
  return <section className="card panel" aria-label="Plan-Drift Guard">
    <h3>4. Allocation review · Plan-Drift Guard</h3>
    <div className="age-chips" aria-label="Explainable reallocation decision">
      <div className="age-chip">
        <small>Previous need</small>
        <strong>{request.requestedQuantity} blankets</strong>
        <small>{request.activeCoverageQuantity} planned · {request.deliveredQuantity} handed off</small>
      </div>
      <div className="age-chip">
        <small>Updated verified need</small>
        <strong>{latest ? latest.peopleLacking + ' reported' : 'No field report yet'}</strong>
        <small>{latest ? latest.verification + ' · ' + freshness.label : 'Record observation to compare'}</small>
      </div>
      <div className="age-chip">
        <small>Protected packages (locked)</small>
        <strong>{protectedTasks.length ? protectedTasks.map(taskLabel).join(', ') : 'None in custody'}</strong>
        <small>Claimed/collected stock is never silently redirected.</small>
      </div>
      <div className="age-chip">
        <small>Reassignable packages</small>
        <strong>{reassignableTasks.length ? bags(reassignableTasks) : 'None eligible'}</strong>
        <small>Released only by whole-mission cancellation.</small>
      </div>
    </div>
    <p className="notice"><strong>Proposed next action:</strong> {nextStepSummary}</p>
    {change && <div className="notice warning" role="alert">
      <b>Field need {prior ? prior.peopleLacking + ' → ' : ''}{latest.peopleLacking} · request {request.requestedQuantity}</b>
      <p>{Math.abs(change.difference)} {change.difference > 0 ? 'fewer' : 'more'} blankets reported than outstanding.
        {change.surplus > 0 && ' Active missions cover ' + change.surplus + ' more than reported.'}</p>
    </div>}
    {retained && <p className="notice">{retained.text}</p>}
    {latest?.beforeHandoff ? <p className="notice">This count predates a reported handoff. Get a new count to reassess unmet need.</p> : uncertain && <p className="notice warning">Confirm this count before changing demand. The latest report is {latest.verification.toLowerCase()} and {freshness.bucket.toLowerCase()}.</p>}
    <h4>Safe adjustment</h4>
    <p>Reserved at hubs <b>{plan.reserved}</b> (including {plan.claimed} claimed) · With volunteers <b>{plan.collected}</b> · Delivered {request.deliveredQuantity} · Free in this city {plan.free}</p>
    {plan.active.map(m => <p key={m.missionId}>{bags(m.tasks)} · {m.state.toLowerCase()} · {
      m.tasks.every(t => t.state === 'AVAILABLE') ? 'Eligible for whole-mission cancellation' :
      'Locked as one mission · ' + m.tasks.map(t => bagCode(t.bundleId) + ' ' + ({ DELIVERED: 'handoff reported', PICKED_UP: 'collected', CLAIMED: 'claimed', AVAILABLE: 'reserved' })[t.state]).join(', ')
    }</p>)}
    <div className="inline-subform">
      <label>Proposed request including deliveries<input type="number" min="0" max="100000" value={input} onChange={e => { setInput(e.target.value); setConfirmed(false) }} /></label>
      <label>Deliver by (IST, optional){currentDeadline && ' · current ' + currentDeadline.replace('T', ' ')}
        <input type="datetime-local" max="9999-12-31T23:59" value={deadline} onChange={e => { setDeadline(e.target.value); setConfirmed(false) }} />
      </label>
      {plan.error ? <>
        <p role="alert" className="notice warning">{plan.error}</p>
        <button className="secondary" onClick={() => { setInput(String(request.requestedQuantity)); setKeeping(Boolean(change)) }}>Keep current request</button>
      </> : <>
        <h4>Approval</h4>
        <b>Request {request.requestedQuantity} → {target} · Active coverage {request.activeCoverageQuantity} → {plan.after}</b>
        {plan.ids.length > 0 && <p>Approval cancels {plan.ids.length} whole mission(s) and frees {bags(plan.released)} in the same transaction. Other coordinators can reserve these bags once free.</p>}
        {changed && <>
          {uncertain && <label className="checkbox-inline"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I confirmed the proposed demand with the field team.</label>}
          <div className="row wrap-actions">
            <button disabled={busy || (uncertain && !confirmed) || (deadline && !Number.isFinite(Date.parse(deadline + '+05:30')))} onClick={approve}>{plan.ids.length ? 'Approve revision and cancel listed missions' : 'Approve request revision'}</button>
            <button className="secondary" disabled={busy} onClick={() => { setInput(String(request.requestedQuantity)); setDeadline(currentDeadline); setConfirmed(false); setKeeping(Boolean(change)) }}>Keep current request</button>
          </div>
        </>}
        {keeping && !changed && <form onSubmit={e => {
          e.preventDefault()
          save({ action: 'keep', requestId: request.requestId, expectedRequestVersion: request.version,
            observationId: latest.id, reason: new FormData(e.currentTarget).get('reason') })
        }}>
          <label>Why retain this count?<input name="reason" required maxLength={500} /></label>
          <button disabled={busy}>Save decision</button>
        </form>}
        <small>Coordinator approval required. Replacement reservations and approvals are separate steps.</small>
        {plan.rebook.total > 0 && <p>First reserve {bags(plan.rebook.bundles)} under Plan a mission and approve the draft.</p>}
        {target - request.deliveredQuantity - plan.after > plan.rebook.total && <p>No fitting bags for the remaining {target - request.deliveredQuantity - plan.after - plan.rebook.total}.</p>}
        {plan.options.length > 0 && <b>Other site options · alternatives using remaining bags</b>}
        {plan.options.map(o => <div key={o.siteId} className="row wrap-actions">
          <span>{bags(o.bundles)} → {getReliefSite(o.siteId, sites)?.name ?? o.siteId} · {o.total} blankets</span>
          <button className="secondary compact-btn" disabled={busy || changed || plan.rebook.total > 0} onClick={() => openSite(o.siteId)}>Review site</button>
        </div>)}
      </>}
    </div>
  </section>
}
