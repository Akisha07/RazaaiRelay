import { useState } from 'react'
import { getReliefSite } from './geography'
import { formatIstTimestamp } from './weather'
import { latestObservationForSite } from './reliefDomain'

const stamp = at => formatIstTimestamp(new Date(at))

export function ReviewDecision({ report, proposal, busy, save }) {
  const [reason, setReason] = useState('')
  const send = action => save({ action, reason: reason.trim(), ...(proposal ? { proposalId: proposal.id }
    : { siteId: report.siteId, observationId: report.id }) })
  return <div className="inline-subform">
    <small>{proposal ? 'Approval adds this destination. Its count still requires review.' :
      'Approval verifies this observation for planning. Create or revise the blanket request separately.'}</small>
    <label>Decision reason<input required value={reason} maxLength={500} onChange={e => setReason(e.target.value)}
      placeholder="How was the count or location checked?" /></label>
    <div className="row wrap-actions">
      <button disabled={busy || !reason.trim()} onClick={() => send(proposal ? 'approveSite' : 'verify')}>
        {proposal ? 'Approve relief site' : 'Approve for planning'}</button>
      <button className="secondary" disabled={busy || !reason.trim()} onClick={() => send(proposal ? 'rejectSite' : 'reject')}>
        {proposal ? 'Reject proposal' : 'Reject report'}</button>
    </div>
  </div>
}

function Evidence({ report }) {
  const a = report.ageBands
  return <>
    <p><b>{report.peopleLacking} {report.peopleLacking === 1 ? 'person' : 'people'} lacking blankets</b> · {report.exposure}</p>
    <small>{!a || a.unknown ? 'Age breakdown unavailable' :
      'Ages 0–5 · ' + a.band0to5 + ' / 6–17 · ' + a.band6to17 + ' / 18–59 · ' + a.band18to59 +
      ' / 60+ · ' + a.band60plus + ' / Unknown · ' + a.notRecorded}</small>
    {report.notes && <p>{report.notes}</p>}
  </>
}

export function ReportInbox({ archived = [], field, observations, sites, requests, busy, refresh, save, open }) {
  const proposals = field.proposals ?? []
  const current = new Set([...new Set(observations.filter(o => !archived.includes(o.siteId)).map(o => o.siteId))].map(id => latestObservationForSite(observations, id).id))
  const pending = o => current.has(o.id) && o.verification === 'Unverified'
  const sorted = [...observations].sort((a,b) => Number(pending(b)) - Number(pending(a)) || b.reportedAt - a.reportedAt)
  return <section className="report-inbox">
    <div className="row section-title"><h2>Field reports</h2>
      <button className="secondary" disabled={busy} onClick={refresh}>Refresh reports</button></div>
    <details className="concept-help">
      <summary>How field report verification works</summary>
      <p>Submitted counts and new-location proposals remain unverified until a coordinator approves or rejects with a reason. Verifying records team review—it does not independently confirm deliveries or alter active missions.</p>
    </details>
    {field.status !== 'ready' ? <p role="status">Reports unavailable or loading. Refresh to check again.</p> : <>
      <p>Reports awaiting review · {sorted.filter(pending).length} &nbsp; Pending locations · {proposals.filter(p => !p.decision).length}</p>
      {proposals.map(p => <details className="card panel" key={p.id}>
        <summary>{p.decision ? p.decision.placeId ? 'Site approved' : 'Proposal rejected' : 'Review new location'} · {p.location.name} · {p.location.cityId === 'mumbai' ? 'Mumbai' : 'Delhi'}</summary>
        <p>{p.role} · {p.actor} · {stamp(p.at)}</p>
        <small>Proposed pin · {p.location.latitude}, {p.location.longitude}</small>
        <Evidence report={p.values}/>
        {p.decision ? <p>{p.decision.actor} · {stamp(p.decision.at)} · {p.decision.reason}</p> :
          <ReviewDecision proposal={p} busy={busy} save={save}/>}
      </details>)}
      {sorted.map(o => {
        const site = getReliefSite(o.siteId, sites)
        const request = requests?.find(r => r.siteId === o.siteId)
        const decisions = field.events.filter(e => e.observationId === o.id && e.requestId)
        return <article className="card panel" key={o.id}>
          <div className="row section-title"><h3>{site?.name ?? o.siteId} · {site?.city}</h3>
            <span className={pending(o) ? 'pill warning' : 'pill'}>{o.verification}{archived.includes(o.siteId) ? ' · Archived site' : !current.has(o.id) && ' · Earlier count'}</span></div>
          <small>{o.reporterRole && o.reporterRole !== o.reportedBy && o.reporterRole + ' · '}{o.reportedBy || 'Reporter unavailable'} · {stamp(o.reportedAt)}</small>
          <Evidence report={o}/>
          {(o.verifiedBy || o.reviewedBy) && <p>{o.verification} by {o.verifiedBy || o.reviewedBy} · {o.verifiedAt && stamp(o.verifiedAt) + ' · '}{o.reason || 'No reason recorded'}</p>}
          {decisions.map(e => <p key={e.id}>{e.text} · {e.actor} · {stamp(e.at)}</p>)}
          <p>{!requests ? 'Checking requests…' : request ? 'Current site request · ' + request.requestedQuantity + (request.requestedQuantity === 1 ? ' blanket · ' : ' blankets · ') +
            request.uncoveredQuantity + ' uncovered' : 'No approved blanket request'}</p>
          {request && <details><summary>Request details</summary>
            <small>{request.requestId} · {stamp(request.createdAt)}</small>
            <p>{request.activeCoverageQuantity} committed · {request.deliveredQuantity} reported distributed</p>
          </details>}
          {pending(o) && <details><summary>Review report</summary>
            <ReviewDecision report={o} busy={busy} save={save}/></details>}
          {current.has(o.id) && <button className="secondary compact-btn" onClick={() => open(o.siteId, o.verification !== 'Verified' ? 'section-situation' : request ? 'delivery-review' : 'section-request')}>
            {o.verification !== 'Verified' || !requests ? 'Open site' : request ? 'Update blanket request' : 'Create blanket request'}</button>}
        </article>
      })}
    </>}
  </section>
}
