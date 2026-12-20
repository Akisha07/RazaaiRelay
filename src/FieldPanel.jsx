import { useState, useRef } from 'react'
import { mergeConfiguredPlaces, getReliefSite } from './geography'
import { EXPOSURE_OPTIONS, validateObservationDraft } from './reliefDomain'
import { adjustment, bagCode, drift } from './drift'
import { Pin } from './Intake'
import { fieldRequest } from './pickupClient'

const labels = { band0to5: '0–5', band6to17: '6–17', band18to59: '18–59', band60plus: '60+', notRecorded: 'Not recorded' }

export function ObservationForm({ places, assignedCity = null, token, onExpired, siteId, onSaved, onCancel }) {
  const [propose, setPropose] = useState(false)
  const [city, setCity] = useState(assignedCity || 'mumbai')
  const effectiveCity = assignedCity || city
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
      body.location = { name: values.place.trim(), cityId: effectiveCity, latitude: Number(coords[0]), longitude: Number(coords[1]) }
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
      <label>City{assignedCity ? <input readOnly value={assignedCity === 'mumbai' ? 'Mumbai' : 'Delhi'} /> : <select value={city} onChange={e => { setCity(e.target.value); select(['', '']) }}>
        <option value="mumbai">Mumbai</option><option value="delhi">Delhi</option>
      </select>}</label>
      <Pin key={effectiveCity} city={effectiveCity} coords={coords} select={select} color="#087069" />
      <small>Tap the map or enter coordinates.</small>
      {['Latitude', 'Longitude'].map((name,i) => <label key={name}>{name}
        <input type="number" step="any" required value={coords[i]}
          onChange={e => select(coords.map((c,j) => i === j ? e.target.value : c))}/></label>)}
    </>}
    {!siteId && !propose && <label>Relief site<select name="site" required defaultValue="">
      <option value="">Choose site</option>
      {mergeConfiguredPlaces(places).sites.filter(s => !places?.archivedSiteIds?.includes(s.id) && (!assignedCity || s.cityId === assignedCity)).map(s => <option key={s.id} value={s.id}>{s.city} · {s.displayName}</option>)}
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

export function RevisionFeedbackBanner({
  feedback,
  request = null,
  pendingOp = null,
  busy = false,
  onRetry,
  onCheckServer,
  onPlanMission,
}) {
  if (!feedback) return null
  return (
    <div className={'notice' + (feedback.ok && feedback.refreshOk !== false ? '' : ' warning')} role={feedback.ok ? 'status' : 'alert'}>
      {feedback.ok ? (
        <div>
          <b>Saved on server:</b>{' '}
          {feedback.action === 'keep'
            ? (feedback.requestsOk && feedback.after !== null
              ? `Kept approved blanket request at ${feedback.after} blankets.`
              : 'Recorded keeping the existing blanket request.')
            : !feedback.requestsOk
              ? `Blanket request update was accepted by the server${feedback.requestedTarget != null ? ` (${feedback.requestedTarget} blankets requested)` : ''}, but updated totals could not be retrieved right now.`
              : feedback.before !== null && feedback.after !== null && feedback.before !== feedback.after
                ? `Updated blanket request from ${feedback.before} to ${feedback.after} blankets.`
                : feedback.after !== null
                  ? `Blanket request confirmed at ${feedback.after} blankets.`
                  : 'Updated blanket request.'}
          {feedback.cancelledCount > 0 && ` Cancelled ${feedback.cancelledCount} unclaimed ${feedback.cancelledCount === 1 ? 'mission' : 'missions'} and returned bags to free stock.`}
          {feedback.refreshOk === false && (
            <p className="notice warning" style={{ marginTop: '8px' }} role="alert">
              Could not refresh all records ({feedback.refreshError || 'check records'}). Click Refresh records before planning — do not re-submit this update.
            </p>
          )}
          <div className="row wrap-actions" style={{ marginTop: '8px' }}>
            {feedback.refreshOk === false && onCheckServer && (
              <button type="button" className="secondary compact-btn" disabled={busy} onClick={onCheckServer}>
                Refresh records
              </button>
            )}
            {feedback.refreshOk && feedback.requestsOk && request?.uncoveredQuantity > 0 && onPlanMission && (
              <button type="button" className="compact-btn" onClick={onPlanMission}>
                Plan a mission ({request.uncoveredQuantity} blankets still uncovered)
              </button>
            )}
          </div>
        </div>
      ) : (
        <div>
          <b>{feedback.superseded ? 'Records changed on server:' : 'Update not confirmed:'}</b> {feedback.message}
          {feedback.uncertain && pendingOp && (
            <div className="row wrap-actions" style={{ marginTop: '8px' }}>
              <button type="button" className="compact-btn" disabled={busy} onClick={() => onRetry?.(pendingOp)}>
                Retry same update
              </button>
              {onCheckServer && (
                <button type="button" className="secondary compact-btn" disabled={busy} onClick={onCheckServer}>
                  Check server state
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function DriftPanel({
  request,
  retained,
  history,
  data,
  requests,
  busy,
  save,
  freshness,
  openSite,
  sites,
  pendingOp = null,
  revisionFeedback = null,
  onClearFeedback,
  onClearPendingOp,
  onRetryPendingOp,
  onPlanMission,
  onRefreshSite,
}) {
  const [latest] = history
  const [verified] = history.filter(o => o.verification === 'Verified')
  const change = drift(request, latest)
  const [input, setInput] = useState(String(retained ? request.requestedQuantity : change?.target ?? request.requestedQuantity))
  const currentDeadline = request.deliverBy
    ? new Date(Date.parse(request.deliverBy) + 330 * 60000).toISOString().slice(0, 16) : ''
  const [deadline, setDeadline] = useState(currentDeadline)
  const [keeping, setKeeping] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const target = input === '' ? NaN : Number(input)
  const plan = adjustment(request, data, target, requests)
  const uncertain = latest && (latest.beforeHandoff || latest.verification !== 'Verified' || freshness?.bucket !== 'Fresh')
  const changed = target !== request.requestedQuantity || Boolean(deadline && deadline !== currentDeadline)
  const lockedMissions = plan.active.filter(m => m.tasks.some(t => t.state !== 'AVAILABLE'))
  const committed = plan.active.flatMap(m => m.tasks).filter(t => t.state !== 'DELIVERED')
  const protectedTasks = committed.filter(t => ['PICKED_UP', 'CLAIMED'].includes(t.state))
  const cancellations = plan.active.filter(m => plan.ids?.includes(m.missionId))
  const releasedBlankets = cancellations.reduce((n, m) => n + m.tasks.reduce((s, t) => s + t.blankets, 0), 0)
  const blocked = lockedMissions.some(m => m.tasks.some(t => t.state === 'AVAILABLE'))

  const hasUnresolvedFeedback = Boolean(revisionFeedback && (!revisionFeedback.ok || revisionFeedback.refreshOk === false))
  const reset = () => {
    setInput(String(request.requestedQuantity))
    setDeadline(currentDeadline)
    setConfirmed(false)
    setKeeping(Boolean(change))
    onClearPendingOp?.()
    onClearFeedback?.()
  }

  function buildRevisePayload() {
    return {
      ...(deadline && deadline !== currentDeadline && { deliverBy: new Date(deadline + '+05:30').toISOString() }),
      action: 'revise',
      requestId: request.requestId,
      expectedRequestVersion: request.version,
      observationId: latest?.id ?? null,
      requestedQuantity: target,
      cancelMissionIds: plan.ids,
    }
  }

  function approve() {
    save(buildRevisePayload())
  }

  const [expanded, setExpanded] = useState(() => Boolean((change && !retained) || revisionFeedback))

  if (!expanded) {
    return <section id="delivery-review" className="card panel delivery-review">
      <div className="row section-title">
        <div>
          <h3>4. Update blanket request</h3>
          <small>{retained ? 'Coordinator kept the current request (' + request.requestedQuantity + ' blankets).' :
            latest?.beforeHandoff ? 'A handoff happened after the latest report. Current request is ' + request.requestedQuantity + ' blankets.' :
            latest?.verification === 'Rejected' ? 'Latest field report was rejected. Current request remains ' + request.requestedQuantity + ' blankets.' :
            change ? 'Latest field count (' + latest.peopleLacking + ' people) differs from open request (' + request.outstandingQuantity + ' awaiting handoff).' :
            latest ? 'Field report · ' + latest.peopleLacking + ' people. Awaiting handoff · ' + request.outstandingQuantity + ' blankets.' :
            'Current approved request is ' + request.requestedQuantity + ' blankets (no verified report to compare yet).'}</small>
        </div>
        <button type="button" className="secondary compact-btn" onClick={() => setExpanded(true)}>Update blanket request</button>
      </div>
      {(hasUnresolvedFeedback || revisionFeedback?.ok) && (
        <RevisionFeedbackBanner
          feedback={revisionFeedback}
          request={request}
          pendingOp={pendingOp}
          busy={busy}
          onRetry={onRetryPendingOp}
          onCheckServer={onRefreshSite}
          onPlanMission={onPlanMission}
        />
      )}
    </section>
  }

  const stillToAssignAfter = Number.isSafeInteger(target) ? Math.max(0, target - request.deliveredQuantity - (plan.after ?? 0)) : null

  return <section id="delivery-review" className="card panel delivery-review" aria-labelledby="review-title">
    <div className="row section-title">
      <div>
        <h3 id="review-title">4. Update blanket request</h3>
        <small>Change this site&apos;s approved blanket target. Field reports record people counted; missions reserve bags separately.</small>
      </div>
    </div>

    <RevisionFeedbackBanner
      feedback={revisionFeedback}
      request={request}
      pendingOp={pendingOp}
      busy={busy}
      onRetry={onRetryPendingOp}
      onCheckServer={onRefreshSite}
      onPlanMission={onPlanMission}
    />

    <div className="review-counts">
      <div>Old blanket request<strong>{request.requestedQuantity} blankets</strong>
        <small>{request.deliveredQuantity} handed off · {request.outstandingQuantity} awaiting handoff</small></div>
      <div>Proposed blanket request<strong>{Number.isSafeInteger(target) ? target + ' blankets' : 'Enter whole number'}</strong>
        <small>{verified ? `Latest verified count: ${verified.peopleLacking} people` : 'No verified field count yet'}</small></div>
    </div>

    {change && <p role="status">
      {latest.verification === 'Verified' ? 'Latest verified count' : 'Latest unverified report'}: <b>{latest.peopleLacking} people</b>.{' '}
      Approved blanket request is currently <b>{request.requestedQuantity} blankets</b> ({request.outstandingQuantity} awaiting handoff).
    </p>}
    {retained && <p className="notice">{retained.text}</p>}
    {latest?.beforeHandoff ? <p className="notice warning">A handoff happened after the latest report. Collect a newer field count before lowering the request.</p> :
      uncertain && <p className="notice warning">Check with the field team before relying on this count — latest report is {latest.verification.toLowerCase()} ({freshness?.label}).</p>}

    <div className="review-pair">
      <div>
        <h4>Current plan</h4>
        <strong>{request.requestedQuantity} blankets requested</strong>
        <p>{committed.length ? `${committed.reduce((s, t) => s + t.blankets, 0)} blankets assigned to missions` : 'No blankets currently assigned to missions'}</p>
        <p>{protectedTasks.length
          ? `${protectedTasks.reduce((s, t) => s + t.blankets, 0)} blankets protected in volunteer custody (claimed or collected)`
          : 'No claimed or collected bags blocking changes'}</p>
        {blocked && <small>Unclaimed bags on the same mission as a claimed/collected bag must remain on that mission.</small>}
      </div>
      <div>
        <h4>What this change would do</h4>
        {plan.error ? <p role="alert">{plan.error}</p> : <>
          <strong>{changed ? `${request.requestedQuantity} → ${target} blankets` : `Keep ${request.requestedQuantity} blankets`}</strong>
          {cancellations.length ? (
            <p>Cancels <b>{cancellations.length}</b> unclaimed {cancellations.length === 1 ? 'mission' : 'missions'} ({releasedBlankets} blankets return to shared free stock).</p>
          ) : (
            <p>Keeps all existing missions and bag assignments unchanged.</p>
          )}
          <p>After update: <b>{plan.after}</b> assigned · <b>{stillToAssignAfter}</b> still needing allocation{request.deliveredQuantity > 0 ? ` · ${request.deliveredQuantity} already handed off` : ''}.</p>
          {plan.rebook.total > 0 && <small>Next step after saving: reserve replacement bags in Section 6 (Plan a mission). Saving this request never reserves stock automatically.</small>}
        </>}
      </div>
    </div>

    <details>
      <summary>Package accounting and mission details (optional)</summary>
      <p>Current mission packages: {committed.length ? bags(committed) : 'None'}.</p>
      <p>Protected custody packages: {protectedTasks.length ? protectedTasks.map(t => bagCode(t.bundleId) + (t.state === 'CLAIMED' ? ' · claimed' : ' · collected')).join(', ') : 'None'}.</p>
      <p>At hubs · {plan.reserved} reserved (including {plan.claimed} claimed). With volunteers · {plan.collected}. Reported handoffs · {request.deliveredQuantity}. Shared city free stock · {plan.free} blankets.</p>
      {plan.active.map(m => <p key={m.missionId}>{bags(m.tasks)} · {m.tasks.every(t => t.state === 'AVAILABLE')
        ? 'Whole mission eligible for cancellation' : 'Locked · cannot cancel this mission'}</p>)}
      {!plan.error && plan.options?.length > 0 && <>
        <p><b>Other sites in {request.cityId === 'mumbai' ? 'Mumbai' : 'Delhi'} needing free stock:</b></p>
        {plan.options.map(o => <div key={o.siteId} className="row wrap-actions">
          <span>{bags(o.bundles)} → {getReliefSite(o.siteId, sites)?.name ?? o.siteId} · {o.total} blankets</span>
          <button type="button" className="secondary compact-btn" disabled={busy || changed || (plan.rebook?.total ?? 0) > 0} onClick={() => openSite(o.siteId)}>Review site</button>
        </div>)}
      </>}
    </details>

    <div className="inline-subform">
      <label>New total blanket request (includes {request.deliveredQuantity} reported handoffs)
        <input type="number" min="0" max="100000" value={input} onChange={e => {
          setInput(e.target.value)
          setConfirmed(false)
          onClearPendingOp?.()
          if (!hasUnresolvedFeedback) onClearFeedback?.()
        }} />
      </label>
      <label>Deliver by (IST, optional){currentDeadline && ' · current ' + currentDeadline.replace('T', ' ')}
        <input type="datetime-local" max="9999-12-31T23:59" value={deadline} onChange={e => {
          setDeadline(e.target.value)
          setConfirmed(false)
          onClearPendingOp?.()
          if (!hasUnresolvedFeedback) onClearFeedback?.()
        }} />
      </label>
      {plan.error ? (
        <div className="row wrap-actions">
          <button type="button" className="secondary" disabled={busy} onClick={reset}>Keep current ({request.requestedQuantity} blankets)</button>
        </div>
      ) : <>
        {changed && <>
          {uncertain && <label className="checkbox-inline"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I confirmed this blanket target with the field team.</label>}
          <div className="row wrap-actions">
            <button type="button" disabled={busy || (uncertain && !confirmed) || (deadline && !Number.isFinite(Date.parse(deadline + '+05:30')))} onClick={approve}>
              {busy ? 'Saving…' : plan.ids?.length
                ? `Update blanket request & cancel ${cancellations.length} unclaimed ${cancellations.length === 1 ? 'mission' : 'missions'}`
                : 'Update blanket request'}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={reset}>Cancel edits</button>
          </div>
        </>}
        {!changed && <div className="row wrap-actions">
          {latest && <button type="button" className="secondary compact-btn" disabled={busy} onClick={() => setKeeping(v => !v)}>
            {keeping ? 'Hide keep-reason' : `Log keeping ${request.requestedQuantity} blankets`}
          </button>}
          <button type="button" className="secondary compact-btn" disabled={busy} onClick={() => {
            setExpanded(false)
            if (!hasUnresolvedFeedback) onClearFeedback?.()
          }}>Collapse</button>
        </div>}
        {keeping && !changed && latest && <form onSubmit={e => {
          e.preventDefault()
          save({ action: 'keep', requestId: request.requestId, expectedRequestVersion: request.version,
            observationId: latest.id, reason: new FormData(e.currentTarget).get('reason') })
        }}>
          <label>Reason for keeping {request.requestedQuantity} blankets<input name="reason" required maxLength={500} /></label>
          <button disabled={busy}>{busy ? 'Saving…' : 'Save decision'}</button>
        </form>}
      </>}
    </div>
  </section>
}
