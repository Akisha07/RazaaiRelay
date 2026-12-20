import { useMemo, useState } from 'react'
import { allocationPlan, siteCoverage } from './coverage'
import { bagCode, compareFieldAndRequest } from './drift'
import { MissionLabel } from './PackageLabels'
import { formatEvidenceStatus } from './operations'

export function Coverage({ request, missions, history = [], verified, free, fromReport }) {
  const c = siteCoverage(request, missions)
  if (!c) return <p className="notice warning">Coverage is changing. Refresh records before allocating.</p>
  const comparison = compareFieldAndRequest(request, history.length ? history : (verified ? [verified] : []))
  return <div className="coverage-summary">
    <div className="explain-box" role="region" aria-label="Field report versus approved blanket request">
      <b>Field report vs. approved blanket request</b>
      <div className="review-counts" style={{ marginTop: '8px' }}>
        <div>Latest verified field count<strong>{comparison.verified ? comparison.verified.peopleLacking + (comparison.verified.peopleLacking === 1 ? ' person' : ' people') : 'No verified count'}</strong></div>
        <div>Approved blanket request<strong>{request.requestedQuantity} {request.requestedQuantity === 1 ? 'blanket' : 'blankets'}</strong></div>
      </div>
      <p style={{ marginTop: '8px' }}>{comparison.summary}</p>
      {comparison.unverifiedPending && (
        <small>A newer unverified report of {comparison.latest.peopleLacking} {comparison.latest.peopleLacking === 1 ? 'person' : 'people'} is awaiting coordinator review.</small>
      )}
    </div>

    <div className="situation-grid" style={{ marginTop: '12px' }}>
      <div className="situation-stat"><small>Approved blanket request</small><b>{request.requestedQuantity}</b>
        <small>{fromReport ? 'Created from a verified field report' : formatEvidenceStatus(request.evidenceStatus)}</small></div>
      <div className="situation-stat"><small>Assigned to missions</small><b>{c.committed}</b>
        <small>{c.reserved} reserved at hubs · {c.transit} with volunteers</small></div>
      <div className="situation-stat"><small>Reported handed off</small><b>{c.delivered}</b>
        <small>Volunteer handoff reports</small></div>
      <div className="situation-stat"><small>Still needs allocation</small><b>{c.unallocated}</b>
        <small>Needs a mission plan</small></div>
    </div>
    <p><b>{c.outstanding} awaiting handoff</b> · {c.committed} assigned to missions + {c.unallocated} still needing allocation.</p>
    <small>Shared city stock available across all hubs in this city · {free} free blankets.</small>
  </div>
}

export function Allocation({ request, free, points, busy, selected, amount, setAmount, onSelect, onRepack }) {
  const [review, setReview] = useState(null)
  const [splitInput, setSplitInput] = useState('')
  const [message, setMessage] = useState('')
  const [children, setChildren] = useState([])
  const target = amount === '' ? request.uncoveredQuantity : Number(amount)
  const plan = useMemo(() => target <= request.uncoveredQuantity &&
    allocationPlan(selected.length ? free.filter(b => selected.includes(b.taskId)) : free, target),
  [free, target, selected, request.uncoveredQuantity])
  const point = b => points.get(b.pointId)?.name ?? b.pointId
  const signature = JSON.stringify([request.version, target, plan?.parent?.bundleId, plan?.whole?.map(b => b.taskId)])
  const reviewing = review?.signature === signature
  const defaultBags = plan?.bags ?? []
  const parsedCustomBags = (splitInput.trim() ? splitInput : defaultBags.join(', '))
    .split(/[\s,]+/).filter(Boolean).map(Number)
  const validSplit = Boolean(plan?.parent) &&
    parsedCustomBags.length >= 2 &&
    parsedCustomBags.length <= 10 &&
    parsedCustomBags.every(n => Number.isSafeInteger(n) && n >= 1) &&
    parsedCustomBags.reduce((sum, n) => sum + n, 0) === plan.parent.blankets
  const splitBags = validSplit ? parsedCustomBags : defaultBags

  async function split() {
    if (!validSplit) return
    const result = await onRepack({ bundleId: plan.parent.bundleId, pointId: plan.parent.pointId,
      bags: splitBags, clientRequestId: review.id })
    if (!result) return
    setMessage(result.message)
    if (result.children) {
      setChildren(result.children)
      const firstMatch = result.children.find(c => c.blankets === splitBags[0]) || result.children[0]
      onSelect([...plan.whole.map(b => b.taskId), firstMatch.taskId])
      setReview(null)
      setSplitInput('')
    }
  }
  return <section className="allocation-plan">
    <label>Blankets to allocate
      <input type="number" min="1" max={request.uncoveredQuantity} step="1" disabled={busy}
        value={amount} placeholder={String(request.uncoveredQuantity)} onChange={e => setAmount(e.target.value)} />
    </label>
    <small>{selected.length ? 'Using checked bags only. Clear selection to use all hubs.' :
      'Using shared city stock. Check bags below to choose specific hubs.'} Repacking physically divides an existing unassigned bag without changing total stock; adding new bags is replenishment.</small>
    {selected.length > 0 && <button type="button" className="secondary compact-btn" disabled={busy} onClick={() => onSelect([])}>Clear selection</button>}
    {!plan ? <p role="alert">Choose a whole quantity up to {request.uncoveredQuantity} and check that the bags are free.</p> : <>
      <strong>Proposed · {plan.total} blankets · {request.uncoveredQuantity - plan.total} still uncovered</strong>
      {plan.whole.map(b => <div key={b.taskId}>{point(b)} · Bag {bagCode(b.bundleId)} · {b.blankets} blankets</div>)}
      {plan.parent ? <>
        <div className="notice warning">
          <b>Physical repacking required</b> · {point(plan.parent)} sealed Bag {bagCode(plan.parent.bundleId)} holds <b>{plan.parent.blankets}</b> blankets.
          Dividing it physically (e.g. {plan.bags.join(' + ')}) requires repacking into separate labelled bags.
        </div>
        {reviewing ? <>
          <label>New packages created (comma-separated quantities totalling {plan.parent.blankets})
            <input type="text" disabled={busy} value={splitInput}
              placeholder={defaultBags.join(', ') + ' (or e.g. 7, 5, 3)'}
              onChange={e => setSplitInput(e.target.value)} />
          </label>
          {!validSplit && (
            <p className="field-error" role="alert">Enter 2–10 whole positive bag counts adding up to exactly {plan.parent.blankets} blankets.</p>
          )}
          <p>At the hub, physically repack into {splitBags.length} bags ({splitBags.join(' + ')}). Confirming makes <b>Original package retired</b> permanent (old QR disabled) and creates new unassigned bags until a draft is saved.</p>
          <div className="row wrap-actions">
            <button type="button" disabled={busy || !validSplit} onClick={split}>Repack available package · {splitBags.join(' + ')}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => { setReview(null); setSplitInput('') }}>Go back</button>
          </div>
        </> : <button type="button" disabled={busy} onClick={() => { setSplitInput(defaultBags.join(', ')); setReview({ signature, id: crypto.randomUUID() }) }}>Repack available package</button>}
      </> : <button type="button" disabled={busy} onClick={() => onSelect(plan.whole.map(b => b.taskId))}>Select proposed bags</button>}
    </>}
    {message && <p role="status">{message}</p>}
    {children.length > 0 && (
      <div className="phase1-stack">
        <strong>Original package retired · New packages created ({children.length}) · Print new QR labels</strong>
        {children.map(b => <details key={b.bundleId}>
          <summary>Print new QR label · Bag {bagCode(b.bundleId)} · {b.blankets} blankets</summary>
          <MissionLabel task={b} point={point(b)} />
        </details>)}
      </div>
    )}
  </section>
}
