import { useState } from 'react'
import { Icon } from './Art'
import { CITIES, PUBLIC_LISTING_REFERENCES, getCity } from './geography'
import { deriveAwsFourStateLedger, eligibleBundles } from './operations'
import {
  DEFAULT_FRESHNESS_THRESHOLDS,
  cityFreeStockTotal,
  moveSiteRank,
  rankSitesForCity,
} from './reliefDomain'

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
  mode = 'demo',
  demoState,
  onChangeDemoState,
  forecasts,
  weatherStatus,
  now,
  onOpenSite,
  onRefreshWeather,
  liveAwsData = null,
  liveAwsRequests = [],
  awsRequestsStatus = 'idle',
  awsBusy = false,
  onRefreshAws,
}) {
  const [cityId, setCityId] = useState('delhi')
  const [showWhyOrder, setShowWhyOrder] = useState(false)
  const [coverageModalSiteId, setCoverageModalSiteId] = useState(null)

  const isAwsMode = mode === 'aws'
  const city = getCity(cityId) ?? CITIES[0]
  const { rows: baseRows, isManualOrder } = rankSitesForCity(demoState, city.id, forecasts, now)
  const freeInDemoCity = cityFreeStockTotal(demoState.stockLots, city.id)
  const awsLedger = isAwsMode ? deriveAwsFourStateLedger(liveAwsData) : null
  const freeInAwsTotal = eligibleBundles(liveAwsData?.options, city.id).reduce((n, b) => n + b.blankets, 0)
  const awsRequestsBySite = new Map(liveAwsRequests.map(req => [req.siteId, req]))
  const publicRefs = PUBLIC_LISTING_REFERENCES.filter(ref => ref.cityId === city.id)

  const rows = baseRows.map(row => {
    if (!isAwsMode) return row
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
            <h2>Where blankets are needed most</h2>
            <small>
              {isAwsMode
                ? 'Review reports and planned coverage. Open a site to record a count or assign bags.'
                : 'Select Delhi or Mumbai to review ranked need across fictional sites and open any site workspace.'}
            </small>
          </div>
          <div className="city-switch" role="group" aria-label="Select city">
            {CITIES.map(entry => {
              const openCount = isAwsMode
                ? liveAwsRequests.filter(req => req.cityId === entry.id).length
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
                  {entry.name} ({openCount} open)
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <div className="row wrap-actions">
            <button type="button" className="secondary compact-btn" onClick={onRefreshWeather} disabled={weatherStatus === 'loading'}>
              <Icon name="refresh" size={13} /> Refresh forecasts
            </button>
            <button type="button" className="secondary compact-btn" onClick={() => setShowWhyOrder(v => !v)}>
              {showWhyOrder ? 'Hide ranking rules' : 'Why this order & freshness rules'}
            </button>
          </div>
        </div>

        {isAwsMode && (
          <div className="live-aws-strip">
            <div className="row wrap-actions">
              <span className="pill">Team records</span>
              <span>
                {awsRequestsStatus === 'loading' && 'Loading live requests…'}
                {awsRequestsStatus === 'ready' && (
                  <>
                    <b>{liveAwsRequests.length}</b> open request{liveAwsRequests.length === 1 ? '' : 's'} · <b>{awsLedger?.free ?? 0}</b> free at collection points · <b>{awsLedger?.reserved ?? 0}</b> reserved for live missions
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
              <li><b>Verified &amp; fresh:</b> Verified reports after the latest handoff and under {demoState.thresholds.freshHours} h come first.</li>
              <li><b>Exposure:</b> Outdoors ranks ahead of Partially sheltered, then Indoors.</li>
              <li><b>People lacking blankets:</b> Higher unmet count ranks ahead.</li>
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
      </div>

      <div className="site-rank-list">
        {rows.map((row, index) => {
          const { site, forecastLow, latestObs, freshness, request, awsRequest, needCount, couldCover, unmet } = row
          const coverPct = needCount > 0 ? Math.min(100, (couldCover / needCount) * 100) : 0
          const hasAwsMismatch = isAwsMode && awsRequest && latestObs && !latestObs.beforeHandoff && latestObs.peopleLacking !== awsRequest.outstandingQuantity
          const hasDemoMismatch = !isAwsMode && latestObs && request && request.status !== 'Closed' && latestObs.peopleLacking !== request.needed

          return (
            <article key={site.id} className="card site-rank-card">
              <div className="site-rank-main">
                <div className="site-rank-badge-col">
                  <span className="rank-number" aria-label={`Rank ${index + 1}`}>#{index + 1}</span>
                  {!isAwsMode && <div className="rank-move-btns">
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
                      disabled={index === rows.length - 1}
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
                      <h3>{site.displayName}</h3>
                      <small>{site.area}, {site.city} · approx {site.approxLatitude.toFixed(2)}° N, {site.approxLongitude.toFixed(2)}° E</small>
                    </div>
                    <div className="row wrap-actions">
                      {isAwsMode && (
                        <span className={awsRequest ? 'pill' : 'pill neutral-pill'}>
                          {awsRequest ? `Requested ${awsRequest.requestedQuantity}` : 'No request yet'}
                        </span>
                      )}
                      <span className="pill neutral-pill">{isAwsMode ? 'DEMO · Fictional site' : 'Demo observation'}</span>
                    </div>
                  </div>

                  <div className="site-status-chips">
                    <span className={latestObs?.verification === 'Verified' ? 'pill' : 'pill warning'}>
                      {latestObs?.verification ?? 'Unverified'}
                    </span>
                    <span className={freshnessPillClass(freshness?.bucket)}>
                      {freshness ? `${freshness.bucket} · ${freshness.label}` : 'Open site to add a report'}
                    </span>
                    <span className={exposureBadgeClass(latestObs?.exposure)}>
                      {latestObs?.exposure ?? 'Exposure unknown'}
                    </span>
                    <span className="pill cobalt">
                      Forecast low: {forecastLow !== null ? `${forecastLow.toFixed(1)} °C` : 'Unavailable'}
                    </span>
                    {hasAwsMismatch && (
                      <span className="pill warning">
                        Review change · {latestObs.peopleLacking} reported vs {awsRequest.outstandingQuantity} outstanding
                      </span>
                    )}
                    {hasDemoMismatch && (
                      <span className="pill warning">
                        Field update: {latestObs.peopleLacking} (was {request.needed})
                      </span>
                    )}
                  </div>

                  <div className="site-coverage-row">
                    <div className="site-people-count">
                      <b>{latestObs?.peopleLacking ?? 'No count'}</b>
                      <span>{latestObs?.beforeHandoff ? 'reported before handoff · recount needed' : latestObs ? 'need blankets' : 'Add a field report'}</span>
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
                            <span>Need <b>{awsRequest.requestedQuantity}</b> · planned <b>{awsRequest.activeCoverageQuantity}</b> · handed off <b>{awsRequest.deliveredQuantity}</b> · <b>{freeInAwsTotal}</b> free in {city.name} · <b className={awsRequest.uncoveredQuantity > 0 ? 'shortage-badge' : 'covered-badge'}>{awsRequest.uncoveredQuantity} uncovered</b></span>
                          ) : (
                            <span>Open a request · <b>{freeInAwsTotal}</b> free in {city.name}</span>
                          )
                        ) : (
                          <span>Need <b>{needCount}</b> · could cover <b>{couldCover}</b> · <b className={unmet > 0 ? 'shortage-badge' : 'covered-badge'}>{unmet} unmet</b></span>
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
                            {awsRequest.requestedQuantity} requested, {awsRequest.activeCoverageQuantity} planned and {awsRequest.deliveredQuantity} delivered. The remaining {awsRequest.uncoveredQuantity} still need a plan. Only reserved or handed-off bags count toward coverage.
                          </p>
                        ) : (
                          <p>
                            Open {site.area} to record demand, even with no free stock.
                          </p>
                        )
                      ) : (
                        <p>
                          Site need is <b>{needCount}</b> blankets ({request ? `active demo request (${request.status})` : 'latest observation count'}).{' '}
                          {site.city} collection points currently hold <b>{freeInDemoCity}</b> free blankets, leaving <b>{unmet}</b> unmet.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="site-rank-cta">
                  <button type="button" onClick={() => onOpenSite(site.id)}>
                    {latestObs ? 'Open site detail' : 'Open site and report'} <Icon name="arrowRight" size={15} />
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      {publicRefs.length > 0 && (
        <aside className="card panel public-ref-card" aria-label="Public reference directories">
          <div className="row section-title">
            <div>
              <h3>Public Reference Listings ({city.name})</h3>
              <small>Shown for public transparency only. Never used as collection points or assigned stock.</small>
            </div>
            <span className="pill neutral-pill">Public listing, not a participant</span>
          </div>
          {publicRefs.map(ref => (
            <div key={ref.id} className="public-ref-row">
              <span>{ref.label} · <i>{ref.statusNote}</i></span>
              <a href={ref.sourceUrl} target="_blank" rel="noreferrer" className="source-link">
                View public source
              </a>
            </div>
          ))}
        </aside>
      )}
    </div>
  )
}
