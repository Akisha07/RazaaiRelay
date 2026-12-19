import { useState, useRef } from 'react'
import { mergeConfiguredPlaces, getReliefSite } from './geography'
import { EXPOSURE_OPTIONS, validateObservationDraft } from './reliefDomain'
import { adjustment, bagCode, drift } from './drift'
import { Pin } from './Intake'
import { fieldRequest } from './pickupClient'

const labels = { band0to5: '0–5', band6to17: '6–17', band18to59: '18–59', band60plus: '60+', notRecorded: 'Not recorded' }

export function ObservationForm({ places, token, onExpired, siteId, onSaved, onCancel }) {
  const [propose, setPropose] = useState(false)
  const [city, setCity] = useState('mumbai')
  const [coords, select] = useState(['', ''])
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
    if (propose) {
      delete body.siteId
      body.action = 'propose'
      body.location = { name: values.place.trim(), cityId: city, latitude: Number(coords[0]), longitude: Number(coords[1]) }
    }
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
      select(['', ''])
      setMessage(propose ? 'Location proposed. A coordinator must approve it before assignment.' : 'Report saved. Awaiting coordinator verification.')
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
    {!siteId && <div className="row wrap-actions">
      <button type="button" className={propose ? 'secondary' : ''} onClick={() => { setPropose(false); setMessage('') }}>Existing relief site</button>
      <button type="button" className={propose ? '' : 'secondary'} onClick={() => { setPropose(true); setMessage('') }}>Report a new location</button>
    </div>}
    {propose && <>
      <p>Pending coordinator approval. Use a public meeting point, never a private address.</p>
      <label>Location name<input name="place" required maxLength={60}/></label>
      <label>City<select value={city} onChange={e => { setCity(e.target.value); select(['', '']) }}>
        <option value="mumbai">Mumbai</option><option value="delhi">Delhi</option>
      </select></label>
      <Pin key={city} city={city} coords={coords} select={select} color="#087069" />
      <small>Tap the map or enter coordinates.</small>
      {['Latitude', 'Longitude'].map((name,i) => <label key={name}>{name}
        <input type="number" step="any" required value={coords[i]}
          onChange={e => select(coords.map((c,j) => i === j ? e.target.value : c))}/></label>)}
    </>}
    {!siteId && !propose && <label>Relief site<select name="site" required defaultValue="">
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
      <button disabled={busy}>{busy ? 'Saving…' : propose ? 'Submit pending proposal' : 'Save field report'}</button>
      {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button>}
    </div>
  </form>
}

const bags = tasks => tasks.map(t => bagCode(t.bundleId) + ' (' + t.blankets + ')').join(' + ')

export function DriftPanel({ request, retained, history, data, requests, busy, save, freshness, openSite, sites }) {
  const [latest] = history
  const [verified, prior] = history.filter(o => o.verification === 'Verified')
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
  const committed = plan.active.flatMap(m => m.tasks).filter(t => t.state !== 'DELIVERED')
  const protectedTasks = committed.filter(t => ['PICKED_UP', 'CLAIMED'].includes(t.state))
  const cancellations = plan.active.filter(m => plan.ids?.includes(m.missionId))
  const blocked = lockedMissions.some(m => m.tasks.some(t => t.state === 'AVAILABLE'))
  const reset = () => {
    setInput(String(request.requestedQuantity))
    setDeadline(currentDeadline)
    setConfirmed(false)
    setKeeping(Boolean(change))
  }
  function approve() {
    save({ ...(deadline && deadline !== currentDeadline && { deliverBy: new Date(deadline + '+05:30').toISOString() }),
      action: 'revise', requestId: request.requestId, expectedRequestVersion: request.version,
      observationId: latest?.id ?? null, requestedQuantity: target, cancelMissionIds: plan.ids })
  }
  const [expanded, setExpanded] = useState(false)
  if ((!change || retained) && !expanded) return <section id="delivery-review" className="card panel">
    <p>{retained ? 'Coordinator kept the current request.' : latest?.beforeHandoff ? 'Recount needed after distribution.' :
      latest?.verification === 'Rejected' ? 'Report rejected. Request unchanged.' : latest ? 'No change in requested need.' : 'No report to compare yet.'}</p>
    <button className="secondary compact-btn" onClick={() => setExpanded(true)}>Update blanket request</button>
  </section>
  return <section id="delivery-review" className="card panel delivery-review" aria-labelledby="review-title">
    <h3 id="review-title">{change && !uncertain ? 'Need changed — review delivery plan' :
      change ? 'New count — confirm the reported need' : 'Review delivery plan'}</h3>
    <div className="review-counts">
      <div>Previous verified need<strong>{prior ? prior.peopleLacking + ' people' : 'No previous count'}</strong></div>
      <div>Latest verified need<strong>{verified ? verified.peopleLacking + ' people' : 'Awaiting verification'}</strong></div>
    </div>
    {change && <p role="status">{latest.verification === 'Verified' ? 'Verified count' : 'Unverified report'} · {latest.peopleLacking} people.
      {' '}That is {Math.abs(change.difference)} {change.difference > 0 ? 'fewer' : 'more'} than the {request.outstandingQuantity} {request.outstandingQuantity === 1 ? 'blanket' : 'blankets'} awaiting handoff.</p>}
    {retained && <p className="notice">{retained.text}</p>}
    {latest?.beforeHandoff ? <p className="notice warning">A handoff happened after this report. Get a new count before revising need.</p> :
      uncertain && <p className="notice warning">Check this count with the field team first. The latest report is {latest.verification.toLowerCase()} · {freshness.label}.</p>}
    <div className="review-pair">
      <div>
        <h4>Current plan</h4>
        <strong>{request.requestedQuantity} blankets requested</strong>
        <p>Existing committed packages</p>
        <b>{committed.length ? bags(committed) : 'None'}</b>
        <p>Packages protected by custody</p>
        <b>{protectedTasks.length ? protectedTasks.map(t => bagCode(t.bundleId) + (t.state === 'CLAIMED' ? ' · claimed' : ' · collected')).join(', ') : 'None'}</b>
        {blocked && <small>Other bags on the same mission must stay with it, even if unclaimed.</small>}
      </div>
      <div>
        <h4>Proposed action</h4>
        {plan.error ? <p role="alert">{plan.error}</p> : <>
          <strong>{changed ? 'Update request to ' + target + ' blankets' : 'Keep the current request'}</strong>
          {cancellations.length ? <>
            <p>Cancel {cancellations.length} whole {cancellations.length === 1 ? 'mission' : 'missions'} and return all listed bags to shared stock.</p>
            {cancellations.map(m => <b key={m.missionId}>{bags(m.tasks)}</b>)}
          </> : <p>Keep all existing assignments.</p>}
          <p>{plan.after} stay committed · {target - request.deliveredQuantity - plan.after} still to assign.</p>
          {plan.rebook.total > 0 && <small>Next, reserve {bags(plan.rebook.bundles)} under Plan a mission. Approval here does not reserve replacement bags.</small>}
        </>}
      </div>
    </div>
    <small>Only whole missions with every bag unclaimed can be cancelled. Claimed, collected and handed-off bags cannot be redirected.</small>
    <details>
      <summary>Package accounting and mission eligibility</summary>
      <p>At hubs · {plan.reserved} reserved, including {plan.claimed} claimed. With volunteers · {plan.collected}. Reported handoffs · {request.deliveredQuantity}.</p>
      <p>Shared free city stock · {plan.free} blankets available to all sites.</p>
      {plan.active.map(m => <p key={m.missionId}>{bags(m.tasks)} · {m.tasks.every(t => t.state === 'AVAILABLE')
        ? 'Whole mission eligible for cancellation' : 'Cannot cancel this mission'}</p>)}
    </details>
    <h4>Safe actions available to the coordinator</h4>
    <div className="inline-subform">
      <label>Proposed total request, including {request.deliveredQuantity} reported handoffs<input type="number" min="0" max="100000" value={input} onChange={e => { setInput(e.target.value); setConfirmed(false) }} /></label>
      <label>Deliver by (IST, optional){currentDeadline && ' · current ' + currentDeadline.replace('T', ' ')}
        <input type="datetime-local" max="9999-12-31T23:59" value={deadline} onChange={e => { setDeadline(e.target.value); setConfirmed(false) }} />
      </label>
      {plan.error ? <button className="secondary" disabled={busy} onClick={reset}>Keep current request</button> : <>
        {changed && <>
          {uncertain && <label className="checkbox-inline"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I confirmed the proposed demand with the field team.</label>}
          <div className="row wrap-actions">
            <button disabled={busy || (uncertain && !confirmed) || (deadline && !Number.isFinite(Date.parse(deadline + '+05:30')))} onClick={approve}>{plan.ids.length ? 'Approve revision and cancel listed missions' : 'Approve request revision'}</button>
            <button className="secondary" disabled={busy} onClick={reset}>Keep current request</button>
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
        {plan.options.length > 0 && <details>
          <summary>Other sites that could use the same free bags</summary>
          <small>These are alternatives. Each bag can be reserved once.</small>
          {plan.options.map(o => <div key={o.siteId} className="row wrap-actions">
          <span>{bags(o.bundles)} → {getReliefSite(o.siteId, sites)?.name ?? o.siteId} · {o.total} blankets</span>
          <button className="secondary compact-btn" disabled={busy || changed || plan.rebook.total > 0} onClick={() => openSite(o.siteId)}>Review site</button>
        </div>)}
        </details>}
      </>}
    </div>
  </section>
}
