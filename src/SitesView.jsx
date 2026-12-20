import { useState } from 'react'
import { Icon } from './Art'
import { CITIES, getCity } from './geography'
import { deriveAwsFourStateLedger, inventoryScope, orderByCoverage } from './operations'
import {
  DEFAULT_FRESHNESS_THRESHOLDS,
  cityFreeStockTotal,
  moveSiteRank,
  rankSitesForCity,
} from './reliefDomain'
import {
  filterDemoSites,
  isFeaturedDemoSite,
  loadBrowserHiddenSites,
  saveBrowserHiddenSites,
} from './demoPresentation'

function freshnessPillClass(bucket) {
  if (bucket === 'Fresh') return 'pill'
  if (bucket === 'Ageing') return 'pill warning'
  return 'pill danger'
}

function exposureBadgeClass(exposure) {
  if (exposure === 'Outdoors') return 'pill warning'
  if (exposure === 'Partially sheltered') return 'pill cobalt'
  return 'pill neutral-pill'
}

export function SitesView({
  mode = 'demo', setup, fixture,
  demoState,
  onChangeDemoState,
  forecasts,
  weatherStatus,
  now,
  onOpenSite, onField, cityId, setCityId, siteScope, setSiteScope,
  onRefreshWeather,
  liveAwsData = null,
  liveAwsRequests = [],
  fieldStatus,
  awsRequestsStatus = 'idle',
  awsBusy = false,
  onRefreshAws,
}) {
  const [hiddenSiteIds, setHiddenSiteIds] = useState(() => loadBrowserHiddenSites())
  const [showWhyOrder, setShowWhyOrder] = useState(false)
  const [coverageModalSiteId, setCoverageModalSiteId] = useState(null)

  const isAwsMode = mode === 'aws'
  const city = getCity(cityId) ?? CITIES[0]
  const extraSites = isAwsMode ? (liveAwsData?.places?.sites ?? []) : []
  const { rows: baseRows, isManualOrder } = rankSitesForCity(demoState, city.id, forecasts, now, extraSites)
  const freeInDemoCity = cityFreeStockTotal(demoState.stockLots, city.id)
  const awsLedger = isAwsMode ? deriveAwsFourStateLedger(inventoryScope(liveAwsData, city.id)) : null
  const awsRequestsBySite = new Map(liveAwsRequests.map(req => [req.siteId, req]))

  const archived = liveAwsData?.places?.archivedSiteIds ?? []
  const retired = baseRows.filter(row => archived.includes(row.site.id))
  const mapped = baseRows.filter(row => !archived.includes(row.site.id)).map(row => {
    if (!isAwsMode) {
      const assigned = demoState.missions.filter(m => m.siteId === row.site.id && m.status !== 'Cancelled')
        .reduce((sum, m) => sum + m.blankets, 0)
      return { ...row, couldCover: assigned, unmet: Math.max(0, row.needCount - assigned) }
    }
    const awsReq = awsRequestsBySite.get(row.site.id) ?? null
    const needCount = awsReq ? awsReq.requestedQuantity : 0
    const activeCovered = awsReq ? awsReq.activeCoverageQuantity + awsReq.deliveredQuantity : 0
    const uncovered = awsReq ? awsReq.uncoveredQuantity : 0

    return {
      ...row,
      awsRequest: awsReq,
      needCount,
      activeCovered,
      couldCover: activeCovered,
      unmet: uncovered,
    }
  })

  const rows = isAwsMode && awsRequestsStatus === 'ready' ? orderByCoverage(mapped) : mapped
  const { visibleRows, hiddenCount, otherCount, showingAll } = filterDemoSites({
    rows,
    scope: siteScope,
    hiddenIds: hiddenSiteIds,
  })
  const gaps = rows.filter(row => row.unmet > 0)
  const visibleGaps = visibleRows.filter(row => row.unmet > 0)
  const visibleDemand = visibleGaps.reduce((n, r) => n + r.unmet, 0)

  function toggleHiddenSite(siteId) {
    setHiddenSiteIds(prev => {
      const next = prev.includes(siteId) ? prev.filter(id => id !== siteId) : [...prev, siteId]
      return saveBrowserHiddenSites(next)
    })
  }

  function restoreAllHiddenSites() {
    setHiddenSiteIds(saveBrowserHiddenSites([]))
  }

  function handleThresholdChange(field, value) {
    const num = Number(value)
    if (!Number.isSafeInteger(num) || num < 1 || num > 168) return
    const nextThresholds = { ...demoState.thresholds, [field]: num }
    if (nextThresholds.ageingHours < nextThresholds.freshHours) {
      if (field === 'freshHours') nextThresholds.ageingHours = num
      else nextThresholds.freshHours = num
    }
    onChangeDemoState(prev => ({ ...prev, thresholds: nextThresholds }))
  }

  function handleMove(siteId, delta) {
    onChangeDemoState(prev => moveSiteRank(prev, city.id, siteId, delta, forecasts, now))
  }

  function handleResetOrder() {
    onChangeDemoState(prev => {
      const nextManual = { ...prev.manualOrder }
      delete nextManual[city.id]
      return { ...prev, manualOrder: nextManual }
    })
  }

  const coverageSiteRow = coverageModalSiteId ? rows.find(r => r.site.id === coverageModalSiteId) : null

  return (
    <div className="phase1-stack">
      <div className="card panel sites-header-card">
        <div className="row section-title">
          <div>
            <h2>Relief sites</h2>
            <small>
              {isAwsMode
                ? 'Sites needing supplies come first. Open a site to review its count or plan a delivery.'
                : 'Select Delhi or Mumbai to review ranked need across fictional sites and open any site workspace.'}
            </small>
          </div>
          <div className="row wrap-actions">
            <div className="scope-tabs compact-scope" role="group" aria-label="Site view scope">
              <button
                type="button"
                className={siteScope === 'featured' ? '' : 'secondary'}
                aria-pressed={siteScope === 'featured'}
                onClick={() => { setSiteScope('featured'); setCoverageModalSiteId(null) }}
              >
                Featured demo sites
              </button>
              <button
                type="button"
                className={siteScope === 'all' ? '' : 'secondary'}
                aria-pressed={siteScope === 'all'}
                onClick={() => { setSiteScope('all'); setCoverageModalSiteId(null) }}
              >
                All sites ({rows.length})
              </button>
            </div>
            <div className="city-switch" role="group" aria-label="Select city">
              {CITIES.map(entry => {
                const openCount = isAwsMode
                  ? liveAwsRequests.filter(req => req.cityId === entry.id && req.uncoveredQuantity > 0).length
                  : demoState.requests.filter(req => req.status !== 'Closed' && req.siteId.startsWith(entry.id)).length
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={city.id === entry.id ? '' : 'secondary'}
                    aria-pressed={city.id === entry.id}
                    onClick={() => {
                      setCityId(entry.id)
                      setCoverageModalSiteId(null)
                    }}
                  >
                    {entry.name} {(!isAwsMode || awsRequestsStatus === 'ready') && '(' + openCount + (isAwsMode ? (openCount === 1 ? ' needs stock)' : ' need stock)') : ' open)')}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <p className="simulation-note">
          {showingAll
            ? `Showing all ${rows.length} sites in ${city.name}.`
            : `Showing ${visibleRows.length} featured demo ${visibleRows.length === 1 ? 'site' : 'sites'} in ${city.name}${otherCount > 0 || hiddenCount > 0 ? ` (${otherCount + hiddenCount} more under All sites)` : ''}.`}
          {hiddenCount > 0 && (
            <>
              {' '}<b>Browser-local preference:</b> {hiddenCount} hidden only in Featured demo sites on this browser. {showingAll && 'All sites includes them.'} Shared records are unchanged.{' '}
              <button type="button" className="secondary compact-btn" onClick={restoreAllHiddenSites}>
                Restore {hiddenCount} to Featured
              </button>
            </>
          )}
        </p>

        {city.id === 'mumbai' && <p className="simulation-note">{isAwsMode && !fixture
          ? 'Mumbai physical logistics simulation · Real coordinates and AWS transactions. Relief needs are fictional.'
          : 'Mumbai logistics simulation · Fictional relief needs.'} Forecasts provide context only.</p>}
        {isAwsMode && (
          <div className="live-aws-strip">
            <div className="row wrap-actions">
              <span className="pill">{city.name}{!showingAll ? ' · Featured view' : ''}</span>
              <span>
                {awsRequestsStatus === 'loading' && 'Loading live requests…'}
                {awsRequestsStatus === 'ready' && (
                  <>
                    <b>{visibleDemand}</b> {visibleDemand===1?'blanket':'blankets'} to assign in {!showingAll ? 'featured view' : city.name} ({gaps.reduce((n, r) => n + r.unmet, 0)} across all {rows.length} {city.name} sites)
                    {awsLedger && <> · <b>{awsLedger.free}</b> free blankets across all hubs in this city</>}
                  </>
                )}
                {awsRequestsStatus === 'error' && 'Could not load live requests right now.'}
              </span>
            </div>
            {onRefreshAws && (
              <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={onRefreshAws}>
                <Icon name="refresh" size={13} /> {awsBusy ? 'Refreshing…' : 'Refresh records'}
              </button>
            )}
          </div>
        )}

        <div className="sites-tools">
          {setup && <details className="setup-panel"><summary>Setup · Locations and stock</summary>{setup}</details>}
          <details><summary>Ranking and forecasts · What affects order?</summary>
            <p className="concept-hint">Site priority comes from verified observations and approved requests; Open-Meteo overnight lows only break ties and never add blankets.</p>
            <div className="row wrap-actions">
              <button type="button" className="secondary compact-btn" onClick={onRefreshWeather} disabled={weatherStatus === 'loading'}>Refresh forecasts</button>
              <button type="button" className="secondary compact-btn" onClick={() => setShowWhyOrder(v => !v)}>
                {showWhyOrder ? 'Hide ranking rules' : 'How ranking works'}
              </button>
            </div>
        {showWhyOrder && (
          <section className="why-order-panel" aria-label="Why this order explanation">
            <div className="row section-title">
              <div>
                <strong>Why this order</strong>
                <p>We compare these factors in order. {!isAwsMode && 'Manual changes apply to this session.'}</p>
              </div>
              {isManualOrder && (
                <button type="button" className="secondary compact-btn" onClick={handleResetOrder}>
                  Restore suggested order
                </button>
              )}
            </div>
            <ol className="tier-list">
              {isAwsMode && <li>Uncovered requests first, then sites without requests, then fully covered requests. Within each group we use the following indicators.</li>}
              <li><b>Verified &amp; fresh:</b> Verified reports after the latest handoff and under {demoState.thresholds.freshHours} h come first.</li>
              <li><b>Exposure:</b> Outdoors ranks ahead of Partially sheltered, then Indoors.</li>
              <li><b>People lacking blankets:</b> Higher reported headcounts rank ahead.</li>
              <li><b>Overnight forecast low:</b> A colder night breaks ties. Weather never changes blanket counts.</li>
            </ol>
            {!isAwsMode && <div className="threshold-bar">
              <small><b>Freshness rules (separate from Verification):</b></small>
              <label>
                Fresh under (hours)
                <input
                  type="number"
                  min={1}
                  max={72}
                  value={demoState.thresholds.freshHours}
                  onChange={e => handleThresholdChange('freshHours', e.target.value)}
                />
              </label>
              <label>
                Stale after (hours)
                <input
                  type="number"
                  min={demoState.thresholds.freshHours}
                  max={168}
                  value={demoState.thresholds.ageingHours}
                  onChange={e => handleThresholdChange('ageingHours', e.target.value)}
                />
              </label>
              {demoState.thresholds.freshHours !== DEFAULT_FRESHNESS_THRESHOLDS.freshHours && (
                <button
                  type="button"
                  className="secondary compact-btn"
                  onClick={() => onChangeDemoState(prev => ({ ...prev, thresholds: { ...DEFAULT_FRESHNESS_THRESHOLDS } }))}
                >
                  Reset defaults
                </button>
              )}
            </div>}
          </section>
        )}
          </details>
        </div>
      </div>

      {isAwsMode && fieldStatus !== 'ready' ?
        <p role="status" className="notice">{fieldStatus === 'loading' ? 'Loading reports and ranking sites…' : 'Priority unavailable. Refresh records to try again.'}</p> :
      visibleRows.length === 0 ? (
        <div className="card panel">
          <p className="notice">{rows.length ? 'No visible featured sites. Switch to All sites.' : 'No active sites in this city.'}</p>
        </div>
      ) : (
      <div className="site-rank-list">
        {visibleRows.map((row, index) => {
          const { site, verifiedFresh, latestObs, freshness, request, awsRequest, needCount, couldCover, unmet } = row
          const coverPct = needCount > 0 ? Math.min(100, (couldCover / needCount) * 100) : 0
          const hasAwsMismatch = isAwsMode && awsRequest && latestObs && latestObs.verification !== 'Rejected' && !latestObs.beforeHandoff && latestObs.peopleLacking !== awsRequest.outstandingQuantity
          const hasDemoMismatch = !isAwsMode && latestObs && request && request.status !== 'Closed' && latestObs.peopleLacking !== request.needed
          const blocked = awsRequest?.activeCoverageQuantity ? 'Active missions or bags in custody'
            : awsRequest?.outstandingQuantity ? 'Uncovered demand remains' : ''
          const featured = isFeaturedDemoSite(site.id)
          const isHidden = hiddenSiteIds.includes(site.id)

          return (
            <article key={site.id} className="card site-rank-card">
              <div className="site-rank-main">
                <div className="site-rank-badge-col">
                  <span className="rank-number" aria-label={`Rank ${index + 1}`}>#{index + 1}</span>
                  {!isAwsMode && showingAll && <div className="rank-move-btns">
                    <button
                      type="button"
                      className="secondary icon-mini-btn"
                      disabled={index === 0}
                      aria-label={`Move ${site.area} up`}
                      onClick={() => handleMove(site.id, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="secondary icon-mini-btn"
                      disabled={index === visibleRows.length - 1}
                      aria-label={`Move ${site.area} down`}
                      onClick={() => handleMove(site.id, 1)}
                    >
                      ↓
                    </button>
                  </div>}
                </div>

                <div className="site-rank-body">
                  <div className="row site-title-line">
                    <div>
                      <h3>{isAwsMode ? site.area : site.displayName}</h3>
                      <small className="priority-reason">{latestObs?.beforeHandoff ? 'Recount needed after handoff' : latestObs?.verification === 'Rejected' ? 'Report rejected · Request a new count' : !latestObs ? 'No field report yet. Request a count.' :
                        (verifiedFresh ? 'Fresh verified count' : 'Needs confirmation') + ' · ' + latestObs.exposure.toLowerCase()}</small>
                    </div>
                    <div className="row wrap-actions">
                      {isAwsMode && (
                        <span className={unmet > 0 ? 'pill warning' : awsRequest ? 'pill' : 'pill neutral-pill'}>
                          {awsRequestsStatus !== 'ready' ? (awsRequestsStatus === 'error' ? 'Request unavailable' : 'Request pending') : awsRequest ? unmet > 0 ? unmet + (unmet === 1 ? ' blanket needed' : ' blankets needed') : 'Fully covered' : 'No request yet'}
                        </span>
                      )}
                      {!isAwsMode && <span className="pill neutral-pill">Demo observation</span>}
                    </div>
                  </div>

                  <div className="site-status-chips">
                    {!isAwsMode && <span className={latestObs?.verification === 'Verified' ? 'pill' : 'pill warning'}>
                      {latestObs?.verification ?? 'Unverified'}
                    </span>}
                    <span className={freshnessPillClass(freshness?.bucket)}>
                      {freshness ? `${freshness.bucket} · ${freshness.label}` : 'Open site to add a report'}
                    </span>
                    {!isAwsMode && <span className={exposureBadgeClass(latestObs?.exposure)}>
                      {latestObs?.exposure ?? 'Exposure unknown'}
                    </span>}

                    {hasAwsMismatch && (
                      <span className="pill warning">
                        Compare count · {latestObs.peopleLacking} people reported vs {awsRequest.outstandingQuantity} blankets awaiting handoff
                      </span>
                    )}
                    {hasDemoMismatch && (
                      <span className="pill warning">
                        Field report · {latestObs.peopleLacking} people. Open request · {request.needed} blankets.
                      </span>
                    )}
                  </div>

                  <div className="site-coverage-row">
                    <div className="site-people-count">
                      <b>{latestObs?.peopleLacking ?? 'No count'}</b>
                      <span>{latestObs?.beforeHandoff ? 'people reported before handoff · recount needed' : latestObs ? 'people reported without blankets' : 'Add a field report'}</span>
                    </div>

                    <button
                      type="button"
                      className="coverage-clickable"
                      onClick={() => setCoverageModalSiteId(current => current === site.id ? null : site.id)}
                    >
                      <div className="coverage-bar-track" aria-hidden="true">
                        <div className="coverage-bar-active" style={{ width: `${coverPct}%` }} />
                      </div>
                      <div className="coverage-bar-caption">
                        {isAwsMode ? (
                          awsRequest ? (
                            <><span>Blankets</span>
                            <span className="coverage-figures">{Object.entries({
                              Requested: awsRequest.requestedQuantity, Committed: awsRequest.activeCoverageQuantity,
                              'Reported handoffs': awsRequest.deliveredQuantity, 'Unallocated': awsRequest.uncoveredQuantity,
                            }).map(([name, value]) => <span key={name}>{name}<b>{value}</b></span>)}</span></>
                          ) : (
                            <span>{awsRequestsStatus === 'ready' ? 'No request yet · Open site to record demand' : awsRequestsStatus === 'error' ? 'Refresh to check demand' : 'Waiting for request data'}</span>
                          )
                        ) : (
                          request && request.status !== 'Closed' ? (
                            <span>Blankets requested <b>{needCount}</b> · assigned <b>{couldCover}</b> · <b className={unmet > 0 ? 'shortage-badge' : 'covered-badge'}>{unmet} uncovered</b></span>
                          ) : <span>No open blanket request</span>
                        )}
                        <span className="click-hint">How coverage works</span>
                      </div>
                    </button>
                  </div>

                  {coverageSiteRow?.site.id === site.id && (
                    <div className="explain-box" role="region" aria-label="Coverage explanation">
                      <b>How these figures are calculated for {site.area}:</b>
                      {isAwsMode ? (
                        awsRequest ? (
                          <p>
                            {awsRequest.requestedQuantity} blankets requested, {awsRequest.activeCoverageQuantity} committed and {awsRequest.deliveredQuantity} reported handed off. The remaining {awsRequest.uncoveredQuantity} still need a plan. Coverage includes reserved bags, bags with volunteers and reported handoffs.
                          </p>
                        ) : (
                          <p>
                            Open {site.area} to record demand, even with no free stock.
                          </p>
                        )
                      ) : (
                        <p>
                          {request && request.status !== 'Closed'
                            ? <>Open request · <b>{needCount}</b> blankets. <b>{couldCover}</b> assigned, <b>{unmet}</b> uncovered.</>
                            : 'No open blanket request. Field reports count people only.'}{' '}
                          {site.city} collection points hold <b>{freeInDemoCity}</b> shared free blankets.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="site-rank-cta">
                  <button type="button" onClick={() => onOpenSite(site.id)}>
                    {hasAwsMismatch ? 'Review change' : isAwsMode && unmet ? 'Plan delivery' : latestObs || awsRequest ? 'Open site' : 'Record need'} <Icon name="arrowRight" size={15} />
                  </button>
                  {isAwsMode && <details>
                    <summary>Archive site</summary>
                    {blocked ? <small>{blocked}. Resolve before archiving.</small> :
                      <button className="secondary compact-btn" disabled={awsBusy || awsRequestsStatus !== 'ready'}
                        onClick={() => {
                          if (window.confirm('Archive ' + site.name + ' for everyone? History stays accessible and you can restore it.')) {
                            onField({ action: 'archive', siteId: site.id })
                          }
                        }}>Archive for team</button>}
                  </details>}
                  {featured && (
                    <button
                      type="button"
                      className="secondary compact-btn"
                      title="Browser-local preference only; does not modify shared AWS records."
                      onClick={() => toggleHiddenSite(site.id)}
                    >
                      {isHidden ? 'Restore to Featured' : 'Hide from Featured'}
                    </button>
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>)}
      {isAwsMode && <details className="card panel">
        <summary>Archived sites · {city.name} ({retired.length})</summary>
        {retired.map(({site}) => <div key={site.id} className="row wrap-actions">
          <button className="secondary" onClick={() => onOpenSite(site.id)}>{site.name} · History</button>
          <button disabled={awsBusy} onClick={() => onField({ action: 'restore', siteId: site.id })}>Restore site</button>
        </div>)}
      </details>}
    </div>
  )
}
