import { useMemo, useState } from 'react'
import { allocationPlan, siteCoverage } from './coverage'
import { bagCode } from './drift'
import { MissionLabel } from './PackageLabels'
import { formatEvidenceStatus } from './operations'

export function Coverage({ request, missions, verified, free, fromReport }) {
  const c = siteCoverage(request, missions)
  if (!c) return <p className="notice warning">Coverage is changing. Refresh records before allocating.</p>
  return <div className="coverage-summary">
    <div className="situation-grid">
      <div className="situation-stat"><small>Approved blanket request</small><b>{request.requestedQuantity}</b>
        <small>{fromReport ? 'Created from a coordinator-verified field report' : formatEvidenceStatus(request.evidenceStatus)}</small></div>
      <div className="situation-stat"><small>Mission commitments</small><b>{c.committed}</b>
        <small>{c.reserved} reserved · {c.transit} in transit</small></div>
      <div className="situation-stat"><small>Reported distributions</small><b>{c.delivered}</b>
        <small>Volunteer reports</small></div>
      <div className="situation-stat"><small>Remaining uncovered demand</small><b>{c.unallocated}</b>
        <small>Still needs a plan</small></div>
    </div>
    <p><b>{c.outstanding} awaiting handoff</b> · {c.committed} committed + {c.unallocated} uncovered.</p>
    <small>Latest verified need · {verified ? verified.peopleLacking + ' people at observation' : 'No verified count'}.
      {' '}Shared across all sites in this city · {free} free blankets.</small>
  </div>
}

export function Allocation({ request, free, points, busy, selected, amount, setAmount, onSelect, onRepack }) {
  const [review, setReview] = useState(null)
  const [message, setMessage] = useState('')
  const [children, setChildren] = useState([])
  const target = amount === '' ? request.uncoveredQuantity : Number(amount)
  const plan = useMemo(() => target <= request.uncoveredQuantity &&
    allocationPlan(selected.length ? free.filter(b => selected.includes(b.taskId)) : free, target),
  [free, target, selected, request.uncoveredQuantity])
  const point = b => points.get(b.pointId)?.name ?? b.pointId
  const signature = JSON.stringify([request.version, target, plan?.parent?.bundleId, plan?.whole?.map(b => b.taskId)])
  const reviewing = review?.signature === signature
  async function split() {
    const result = await onRepack({ bundleId: plan.parent.bundleId, pointId: plan.parent.pointId,
      bags: plan.bags, clientRequestId: review.id })
    if (!result) return
    setMessage(result.message)
    if (result.children) {
      setChildren(result.children)
      onSelect([...plan.whole.map(b => b.taskId), result.children[0].taskId])
      setReview(null)
    }
  }
  return <section className="allocation-plan">
    <label>Blankets to allocate
      <input type="number" min="1" max={request.uncoveredQuantity} step="1" disabled={busy}
        value={amount} placeholder={String(request.uncoveredQuantity)} onChange={e => setAmount(e.target.value)} />
    </label>
    <small>{selected.length ? 'Using checked bags only. Clear selection to use all hubs.' :
      'Using shared city stock. Check bags below to choose specific hubs.'}</small>
    {selected.length > 0 && <button type="button" className="secondary compact-btn" disabled={busy} onClick={() => onSelect([])}>Clear selection</button>}
    {!plan ? <p role="alert">Choose a whole quantity up to {request.uncoveredQuantity} and check that the bags are free.</p> : <>
      <strong>Proposed · {plan.total} blankets · {request.uncoveredQuantity - plan.total} still uncovered</strong>
      {plan.whole.map(b => <div key={b.taskId}>{point(b)} · {bagCode(b.bundleId)} · {b.blankets} blankets</div>)}
      {plan.parent ? <>
        <div>{point(plan.parent)} · Bag {bagCode(plan.parent.bundleId)} holds {plan.parent.blankets}.
          Use <b>{plan.bags[0]}</b> and leave <b>{plan.bags[1]}</b> free.</div>
        {reviewing ? <>
          <p>At the hub, prepare two bags of {plan.bags.join(' and ')}. Confirmation permanently retires the original QR.
            Replace it with both new labels. Neither bag is reserved until a draft is saved.</p>
          <button type="button" disabled={busy} onClick={split}>Confirm repack · {plan.bags.join(' + ')}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setReview(null)}>Go back</button>
        </> : <button type="button" disabled={busy} onClick={() => setReview({ signature, id: crypto.randomUUID() })}>Review repack</button>}
      </> : <button type="button" disabled={busy} onClick={() => onSelect(plan.whole.map(b => b.taskId))}>Select proposed bags</button>}
    </>}
    {message && <p role="status">{message}</p>}
    {children.map(b => <details key={b.bundleId}>
      <summary>New label · {bagCode(b.bundleId)} · {b.blankets} blankets</summary>
      <MissionLabel task={b} point={point(b)} />
    </details>)}
  </section>
}
