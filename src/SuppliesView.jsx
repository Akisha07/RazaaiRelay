import { bagCode } from './drift'
import { useState } from 'react'
import { Icon } from './Art'
import {
  CITIES,
  COLLECTION_POINTS,
  getCollectionPoint,
  getReliefSite,
} from './geography'
import { formatIstTimestamp } from './weather'
import { awsPointLedgerCounts, deriveAwsFourStateLedger } from './operations'
import { computeStockLedger, demoPointLedgerCounts, receiveStockLot } from './reliefDomain'

const LEDGER_STATES = [
  { key: 'free', label: 'Free at collection point', tone: 'tone0', desc: 'Unassigned blankets ready to reserve into a mission.' },
  { key: 'reserved', label: 'Reserved for a mission', tone: 'tone1', desc: 'Assigned to a mission and still at the collection point (including claimed, uncollected bags).' },
  { key: 'withVolunteers', label: 'With volunteers', tone: 'tone3', desc: 'Physically collected at a collection point by a volunteer courier.' },
  { key: 'delivered', label: 'Delivered', tone: 'tone2', desc: 'Delivered to site or confirmed by site contact.' },
]

export function SuppliesView({
  mode = 'demo',
  demoState,
  onChangeDemoState,
  initialCityFilter = 'all',
  actorName,
  liveAwsData = null,
  awsBusy = false,
  onRefreshAws,
}) {
  const isAwsMode = mode === 'aws'
  const [cityFilter, setCityFilter] = useState(initialCityFilter)
  const [activeDrillKey, setActiveDrillKey] = useState('free')
  const [receivePointId, setReceivePointId] = useState(COLLECTION_POINTS[0].id)
  const [receiveCount, setReceiveCount] = useState('')
  const [receiveNote, setReceiveNote] = useState('')
  const [receiveError, setReceiveError] = useState('')
  const [receiveNotice, setReceiveNotice] = useState('')

  const awsLedger = isAwsMode ? deriveAwsFourStateLedger(liveAwsData) : null
  const demoLedger = computeStockLedger(demoState, cityFilter)

  if (isAwsMode) {
    const awsInventory = Array.isArray(liveAwsData?.inventory) ? liveAwsData.inventory : []
    const awsPointName = id => awsInventory.find(p => p.id === id)?.name ?? 'Collection point'
    const stateValue = key => awsLedger?.[key] ?? 'Unavailable'
    const reports = awsLedger?.details.delivered ?? []

    return (
      <div className="phase1-stack">
        <section className="card panel" aria-labelledby="supplies-ledger-heading">
          <div className="row section-title">
            <div>
              <div className="row wrap-actions">
                <h2 id="supplies-ledger-heading">Four-State Stock Ledger</h2>
                <span className="pill">Live AWS Inventory</span>
              </div>
              <small>Derived strictly from live AWS DynamoDB bundle and mission records. Delivered counts volunteer-reported handoffs only.</small>
            </div>
            <div className="row wrap-actions">
              <button type="button" className="secondary compact-btn" onClick={() => setActiveDrillKey('total')}>
                Tracked in collection points: <b>{awsLedger?.knownTotal ?? 0}</b> blankets
              </button>
              {onRefreshAws && (
                <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={onRefreshAws}>
                  <Icon name="refresh" size={13} /> {awsBusy ? 'Refreshing…' : 'Refresh AWS'}
                </button>
              )}
            </div>
          </div>

          <div className="ledger-grid">
            {LEDGER_STATES.map(item => {
              const count = stateValue(item.key)
              const active = activeDrillKey === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  className={'ledger-card' + (active ? ' selected' : '')}
                  aria-pressed={active}
                  onClick={() => setActiveDrillKey(item.key)}
                >
                  <span className={'tile ' + item.tone}><Icon name="box" size={18} /></span>
                  <div className="ledger-card-copy">
                    <b>{count}</b>
                    <span>{item.label}</span>
                    <small>{item.key === 'delivered' ? 'Volunteer-reported handoff at destination.' : item.desc}</small>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="explain-box" role="region" aria-label="Live AWS ledger state detail">
            {activeDrillKey === 'total' && (
              <>
                <b>Stock reconciliation ({awsLedger?.knownTotal ?? 0} tracked blankets)</b>
                <p>
                  {awsLedger?.free ?? 0} Free at collection point + {awsLedger?.reserved ?? 0} Reserved for a mission + {awsLedger?.withVolunteers ?? 0} With volunteers + {stateValue('delivered')} Delivered = <b>{awsLedger?.knownTotal ?? 0} tracked blankets</b>.
                </p>
              </>
            )}
            {activeDrillKey === 'free' && (
              <>
                <b>Free at collection point ({awsLedger?.free ?? 0} blankets)</b>
                {(awsLedger?.details.free ?? []).length === 0 ? (
                  <p>0 unassigned blankets are currently free on live AWS (all existing pilot stock is reserved for missions).</p>
                ) : (
                  <ul className="plain-list">
                    {awsLedger.details.free.map((item, idx) => (
                      <li key={item.taskId}>
                        <b>{item.blankets} blankets</b> at <b>{awsPointName(item.pointId)}</b> (package #{idx + 1}, unassigned)
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {activeDrillKey === 'reserved' && (
              <>
                <b>Reserved for a mission ({awsLedger?.reserved ?? 0} blankets)</b>
                {(awsLedger?.details.reserved ?? []).length === 0 ? (
                  <p>No blankets are currently reserved at live AWS collection points.</p>
                ) : (
                  <ul className="plain-list">
                    {awsLedger.details.reserved.map((item, idx) => {
                      const statusLabel = item.state === 'CLAIMED'
                        ? 'Claimed (not yet collected)'
                        : item.missionState === 'DRAFT'
                          ? 'Draft reservation'
                          : 'Unclaimed pickup'
                      return (
                        <li key={item.taskId}>
                          <b>{item.blankets} blankets</b> at <b>{awsPointName(item.pointId)}</b> · Status: {statusLabel} (#{idx + 1})
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
            {activeDrillKey === 'withVolunteers' && (
              <>
                <b>With volunteers ({awsLedger?.withVolunteers ?? 0} blankets)</b>
                {(awsLedger?.details.withVolunteers ?? []).length === 0 ? (
                  <p>0 live AWS blankets have been physically collected by volunteers yet.</p>
                ) : (
                  <ul className="plain-list">
                    {awsLedger.details.withVolunteers.map((item, idx) => (
                      <li key={item.taskId}>
                        <b>{item.blankets} blankets</b> from <b>{awsPointName(item.pointId)}</b> · Physically collected at hub (#{idx + 1})
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {activeDrillKey === 'delivered' && (
              <>
                <b>Delivered ({stateValue('delivered')})</b>
                <p>{awsLedger?.deliveredUnavailableReason ?? 'Volunteer-reported handoffs. See the delivery log for details.'}</p>
                {reports.map(t => <p key={t.taskId}>Bag {bagCode(t.bundleId)} · {t.blankets} blankets → {t.destination}</p>)}
              </>
            )}
          </div>
        </section>

        <div className="work-columns">
          <section className="card panel" aria-labelledby="collection-points-heading">
            <div className="row section-title">
              <div>
                <h3 id="collection-points-heading">Live AWS Collection Points</h3>
                <small>Preserved pilot collection points stored on AWS DynamoDB (city assignment not yet modelled in backend)</small>
              </div>
              <span className="pill">Live AWS</span>
            </div>
            <div className="custody-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Collection point</th>
                    <th>Free</th>
                    <th>Reserved</th>
                    <th>With volunteers</th>
                    <th>Delivered</th>
                    <th>Tracked</th>
                  </tr>
                </thead>
                <tbody>
                  {awsInventory.map(point => {
                    const counts = awsPointLedgerCounts(point)
                    return (
                      <tr key={point.id}>
                        <td>
                          <b>{point.name}</b>
                          <small>Legacy live AWS hub · city unassigned</small>
                        </td>
                        <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('free')}>{counts.free}</button></td>
                        <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('reserved')}>{counts.reserved}</button></td>
                        <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('withVolunteers')}>{counts.withVolunteers}</button></td>
                        <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('delivered')}>{counts.delivered ?? 'Unavailable'}</button></td>
                        <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('total')}><b>{point.total ?? counts.knownTotal}</b></button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card panel" aria-labelledby="receive-stock-heading">
            <div className="row section-title">
              <div>
                <h3 id="receive-stock-heading">Receive Stock</h3>
                <small>Not yet supported by deployed AWS backend</small>
              </div>
              <span className="pill neutral-pill">Unimplemented in backend</span>
            </div>
            <p className="notice warning">
              Adding newly received stock lots is not supported by the live AWS backend yet. Existing live inventory remains preserved as recorded.
            </p>
          </section>
        </div>

        <section className="card panel" aria-labelledby="delivery-log-heading">
          <div className="row section-title">
            <h3 id="delivery-log-heading">Delivery log</h3>
            <span className="pill neutral-pill">Volunteer-reported handoff</span>
          </div>
          <small>No independent beneficiary receipt verification</small>
          {!reports.length && <p>{awsLedger?.deliveredUnavailableReason ?? 'No reported handoffs yet.'}</p>}
          {reports.map(t => <p key={t.taskId} className="custody-detail">
            <b>{t.destination} · {t.blankets} blankets · Bag {bagCode(t.bundleId)}</b>
            <small>From {awsPointName(t.pointId)} · {formatIstTimestamp(new Date(t.deliveredAt))} · {t.deliveredBy}</small>
          </p>)}
        </section>
      </div>
    )
  }

  // Offline local demo view
  const visiblePoints = COLLECTION_POINTS.filter(p => cityFilter === 'all' || p.cityId === cityFilter)
  const pointSummaryRows = visiblePoints.map(point => ({
    point,
    ...demoPointLedgerCounts(demoState, point.id),
  }))

  const lastDeliveryBySite = new Map()
  for (const pk of demoLedger.details.delivered) {
    const current = lastDeliveryBySite.get(pk.siteId)
    if (!current || (pk.deliveredAt ?? 0) > (current.deliveredAt ?? 0)) {
      lastDeliveryBySite.set(pk.siteId, pk)
    }
  }

  function handleReceiveSubmit(event) {
    event.preventDefault()
    setReceiveError('')
    setReceiveNotice('')
    try {
      const next = receiveStockLot(
        demoState,
        { pointId: receivePointId, blankets: Number(receiveCount), note: receiveNote },
        actorName,
      )
      onChangeDemoState(next)
      const point = getCollectionPoint(receivePointId)
      setReceiveNotice(`Received ${receiveCount} blankets into ${point?.displayName ?? 'collection point'}.`)
      setReceiveCount('')
      setReceiveNote('')
    } catch (error) {
      setReceiveError(error.message)
    }
  }

  return (
    <div className="phase1-stack">
      <section className="card panel" aria-labelledby="supplies-ledger-heading">
        <div className="row section-title">
          <div>
            <h2 id="supplies-ledger-heading">Four-State Stock Ledger</h2>
            <small>Local demo stock ledger summing to Total received. Click any card or figure to inspect records.</small>
          </div>
          <div className="row wrap-actions">
            <div className="city-switch" role="group" aria-label="Filter stock by city">
              <button type="button" className={cityFilter === 'all' ? '' : 'secondary'} onClick={() => setCityFilter('all')}>
                All cities
              </button>
              {CITIES.map(c => (
                <button key={c.id} type="button" className={cityFilter === c.id ? '' : 'secondary'} onClick={() => setCityFilter(c.id)}>
                  {c.name}
                </button>
              ))}
            </div>
            <button type="button" className="secondary compact-btn" onClick={() => setActiveDrillKey('total')}>
              Total received: <b>{demoLedger.totalReceived}</b> blankets
            </button>
          </div>
        </div>

        <div className="ledger-grid">
          {LEDGER_STATES.map(item => {
            const count = demoLedger[item.key]
            const active = activeDrillKey === item.key
            return (
              <button
                key={item.key}
                type="button"
                className={'ledger-card' + (active ? ' selected' : '')}
                aria-pressed={active}
                onClick={() => setActiveDrillKey(item.key)}
              >
                <span className={'tile ' + item.tone}><Icon name="box" size={18} /></span>
                <div className="ledger-card-copy">
                  <b>{count}</b>
                  <span>{item.label}</span>
                  <small>{item.desc}</small>
                </div>
              </button>
            )
          })}
        </div>

        <div className="explain-box" role="region" aria-label="Ledger state detail">
          {activeDrillKey === 'total' && (
            <>
              <b>Total received calculation ({demoLedger.totalReceived} blankets)</b>
              <p>
                {demoLedger.free} Free at collection point + {demoLedger.reserved} Reserved for a mission + {demoLedger.withVolunteers} With volunteers + {demoLedger.delivered} Delivered = <b>{demoLedger.totalReceived} blankets received</b>.
              </p>
            </>
          )}
          {activeDrillKey === 'free' && (
            <>
              <b>Free at collection point ({demoLedger.free} blankets)</b>
              <ul className="plain-list">
                {demoLedger.details.free.map(item => (
                  <li key={item.point.id}>
                    <b>{item.point.displayName}</b> ({item.point.area}, {item.point.city}): <b>{item.blankets}</b> free
                    {item.lots.length > 0 && ` — ${item.lots.map(l => `${l.blankets} (${l.note})`).join(', ')}`}
                  </li>
                ))}
              </ul>
            </>
          )}
          {activeDrillKey === 'reserved' && (
            <>
              <b>Reserved for a mission ({demoLedger.reserved} blankets)</b>
              {demoLedger.details.reserved.length === 0 ? (
                <p>No blankets are currently reserved at collection points for missions.</p>
              ) : (
                <ul className="plain-list">
                  {demoLedger.details.reserved.map(pk => {
                    const cp = getCollectionPoint(pk.pointId)
                    const site = getReliefSite(pk.siteId)
                    const statusNote = pk.status === 'Unclaimed'
                      ? 'Unclaimed pickup'
                      : pk.status === 'Claimed'
                        ? 'Claimed (not yet collected)'
                        : pk.status
                    return (
                      <li key={pk.id}>
                        <b>{pk.blankets} blankets</b> · {cp?.displayName} → {site?.displayName} ({statusNote})
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
          {activeDrillKey === 'withVolunteers' && (
            <>
              <b>With volunteers ({demoLedger.withVolunteers} blankets)</b>
              {demoLedger.details.withVolunteers.length === 0 ? (
                <p>No blankets are currently physically collected and out with volunteer couriers.</p>
              ) : (
                <ul className="plain-list">
                  {demoLedger.details.withVolunteers.map(pk => {
                    const cp = getCollectionPoint(pk.pointId)
                    const site = getReliefSite(pk.siteId)
                    return (
                      <li key={pk.id}>
                        <b>{pk.blankets} blankets</b> with <b>{pk.volunteerName}</b> · {cp?.area} → {site?.area} ({pk.status})
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
          {activeDrillKey === 'delivered' && (
            <>
              <b>Delivered ({demoLedger.delivered} blankets)</b>
              {demoLedger.details.delivered.length === 0 ? (
                <p>No completed deliveries yet.</p>
              ) : (
                <ul className="plain-list">
                  {demoLedger.details.delivered.map(pk => {
                    const site = getReliefSite(pk.siteId)
                    return (
                      <li key={pk.id}>
                        <b>{pk.blankets} blankets</b> to <b>{site?.displayName}</b> · {pk.status} ({pk.receiverName || pk.volunteerName})
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </section>

      <div className="work-columns">
        <section className="card panel" aria-labelledby="collection-points-heading">
          <div className="row section-title">
            <div>
              <h3 id="collection-points-heading">Collection Point Breakdown</h3>
              <small>Fictional per-city stock points (demo data)</small>
            </div>
            <span className="pill neutral-pill">fictional/demo</span>
          </div>
          <div className="custody-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Collection point</th>
                  <th>Free</th>
                  <th>Reserved</th>
                  <th>With volunteers</th>
                  <th>Delivered</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {pointSummaryRows.map(row => (
                  <tr key={row.point.id}>
                    <td>
                      <b>{row.point.displayName}</b>
                      <small>{row.point.area}, {row.point.city} · {row.point.approxLatitude.toFixed(2)}° N, {row.point.approxLongitude.toFixed(2)}° E</small>
                    </td>
                    <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('free')}>{row.free}</button></td>
                    <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('reserved')}>{row.reserved}</button></td>
                    <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('withVolunteers')}>{row.withVolunteers}</button></td>
                    <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('delivered')}>{row.delivered}</button></td>
                    <td><button type="button" className="table-num-btn" onClick={() => setActiveDrillKey('total')}><b>{row.total}</b></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card panel" aria-labelledby="receive-stock-heading">
          <div className="row section-title">
            <div>
              <h3 id="receive-stock-heading">Receive Stock</h3>
              <small>Add newly received blankets to a collection point (demo ledger)</small>
            </div>
            <span className="pill neutral-pill">fictional/demo</span>
          </div>
          <form className="inline-subform" onSubmit={handleReceiveSubmit}>
            <label>
              Collection point (fictional city stock)
              <select value={receivePointId} onChange={e => setReceivePointId(e.target.value)}>
                {COLLECTION_POINTS.map(point => (
                  <option key={point.id} value={point.id}>
                    {point.displayName} ({point.city})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Blankets received
              <input type="number" min={1} max={100000} required placeholder="e.g. 12" value={receiveCount} onChange={e => setReceiveCount(e.target.value)} />
            </label>
            <label>
              Receipt note
              <input type="text" placeholder="e.g. Evening local batch" value={receiveNote} onChange={e => setReceiveNote(e.target.value)} />
            </label>
            {receiveError && <p className="field-error" role="alert">{receiveError}</p>}
            {receiveNotice && <p className="notice" role="status">{receiveNotice}</p>}
            <button type="submit">Add received blankets</button>
          </form>
        </section>
      </div>

      <section className="card panel" aria-labelledby="delivery-log-heading">
        <h3 id="delivery-log-heading">Delivery Log &amp; Last Delivery per Site</h3>
        {demoLedger.details.delivered.length === 0 ? (
          <small>No completed deliveries recorded yet.</small>
        ) : (
          <div className="delivery-log-grid">
            <div>
              <h4>Completed deliveries</h4>
              <ul className="plain-list">
                {demoLedger.details.delivered.map(pk => {
                  const cp = getCollectionPoint(pk.pointId)
                  const site = getReliefSite(pk.siteId)
                  return (
                    <li key={pk.id}>
                      <b>{pk.blankets} blankets</b> · From {cp?.area}, {cp?.city} → <b>{site?.displayName}</b> · {pk.status} · {pk.deliveredAt ? formatIstTimestamp(new Date(pk.deliveredAt)) : 'Recorded'}
                    </li>
                  )
                })}
              </ul>
            </div>
            <div>
              <h4>Last delivery per site</h4>
              <ul className="plain-list">
                {[...lastDeliveryBySite.entries()].map(([siteId, pk]) => {
                  const site = getReliefSite(siteId)
                  return (
                    <li key={siteId}>
                      <b>{site?.displayName}</b>: {pk.blankets} blankets ({pk.deliveredAt ? formatIstTimestamp(new Date(pk.deliveredAt)) : 'Recent'})
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
