import { sites, total } from './plan'

function rationale(row) {
  if (row.locked > row.target) return 'Protected stock exceeds demand'
  if (row.delta < 0) return 'Release excess uncollected stock'
  if (row.delta > 0) return 'Fill a gap with available stock'
  if (row.shortfall) return 'No spare stock left'
  return 'Allocation covers demand'
}

export function Recommendation({ draft, plan, review }) {
  const { rows, needs, evidence, unused, shortfall, committed, changed } = draft
  const next = plan.version + 1
  return <section className="card review">
    <div className="row heading">
      <h2>Review recommendation</h2>
      <span className="pill">{changed ? 'Draft · Plan v' + next : 'No changes needed'}</span>
    </div>
    <p className="note">One blanket per person. Fresh verified reports set draft demand. Confirm flagged reports before replacing their planning figures.</p>
    <div className="comparison" tabIndex={0} role="region" aria-label="Allocation comparison">
      <table>
        <thead><tr><th>Location &amp; evidence</th><th>Need<br/>Plan → Draft</th><th>Plan v{plan.version}<br/>Approved</th><th>Locked</th><th>Proposed</th><th>Change</th><th>Unmet</th></tr></thead>
        <tbody>{rows.map((row, i) => {
          const report = evidence[i]
          return <tr key={row.id}>
            <td><b>{sites[i].name}</b>
              <small>Reported {report.unmet} · {report.exposure}</small>
              {report.requiresConfirmation
                ? <small className="confirm">{!report.verified && 'Unverified · '}{report.stale && 'Outdated · '}Confirm report · planning need retained</small>
                : <small>Fresh and verified</small>}
              <small>{rationale(row)}</small>
            </td>
            <td>{plan.needs[i]} → {needs[i]}</td><td>{row.current}</td><td>{row.locked}</td>
            <td><b>{row.proposed}</b></td><td>{row.delta > 0 && '+'}{row.delta}</td><td>{row.shortfall}</td>
          </tr>
        })}</tbody>
        <tfoot><tr><td>Total</td><td>{total(plan.needs)} → {total(needs)}</td>
          <td>{total(plan.approved)}</td><td>{committed}</td><td>{total(rows.map(row => row.proposed))}</td>
          <td>{total(rows.map(row => row.delta))}</td><td>{shortfall}</td></tr></tfoot>
      </table>
    </div>
    <p className="note">{committed} locked at Railway Station Area · {total(rows.map(row => row.reassignable))} currently allocated but reassignable · {unused} unused after revision · {shortfall} unmet</p>
    <p className="note">Keep needed allocations first, then fill gaps from top to bottom. This prototype uses table order to break ties. Exposure and city forecasts inform review only.</p>
    <div className="actions">
      <button className="secondary" onClick={() => review('reject')}>{changed ? 'Reject revision' : 'Close'}</button>
      {changed && <button onClick={() => review('approve')}>Approve demand &amp; Plan v{next}</button>}
    </div>
  </section>
}
