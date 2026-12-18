import { useState } from 'react'
import { Icon } from './Art'
import { CITIES, PUBLIC_LISTING_REFERENCES, getCity } from './geography'
import { forecastForPlace } from './forecast'
import { formatIstTimestamp } from './weather'
import { deriveAwsFourStateLedger } from './operations'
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
  const cityForecast = forecastForPlace(`${city.id === 'delhi' ? 'delhi-chandni-chowk' : 'mumbai-andheri-east'}`, forecasts)
  const { rows: baseRows, isManualOrder, forecastLow } = rankSitesForCity(demoState, city.id, forecasts, now)
  const freeInDemoCity = cityFreeStockTotal(demoState.stockLots, city.id)
  const awsLedger = isAwsMode ? deriveAwsFourStateLedger(liveAwsData) : null
  const freeInAwsTotal = awsLedger?.free ?? 0
  const awsRequestsBySite = new Map(liveAwsRequests.map(req => [req.siteId, req]))
  const publicRefs = PUBLIC_LISTING_REFERENCES.filter(ref => ref.cityId === city.id)

  const rows = baseRows.map(row => {
    if (!isAwsMode) return row
    const awsReq = awsRequestsBySite.get(row.site.id) ?? null
    const needCount = awsReq ? awsReq.requestedQuantity : 0
    const activeCovered = awsReq ? awsReq.activeCoverageQuantity + awsReq.deliveredQuantity : 0
    const uncovered = awsReq ? awsReq.uncoveredQuantity : 0
    const couldCoverFromFree = awsReq ? Math.min(uncovered, freeInAwsTotal) : 0
    return {
      ...row,
      awsRequest: awsReq,
      needCount,
      activeCovered,
      couldCover: activeCovered + couldCoverFromFree,
      unmet: Math.max(0, uncovered - couldCoverFromFree),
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
            <h2>Priority Relief Sites</h2>
            <small>
              {isAwsMode
                ? 'Live AWS requests and stock paired with city forecasts and saved field reports.'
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

        <div className="city-conditions-strip">
          <div className="conditions-lead">
            <span className="pill cobalt">
              <Icon name="thermometer" size={13} /> Open-Meteo Forecast ({city.name})
            </span>
            {weatherStatus === 'loading' && !cityForecast ? (
              <span className="muted-inline">Loading overnight forecast…</span>
            ) : cityForecast?.available ? (
              <span>
                <b>Overnight low (18:00–08:00 IST): {forecastLow !== null ? `${forecastLow.toFixed(1)} °C` : 'Unavailable'}</b>
                {' · '}
                Now {typeof cityForecast.temperature2m === 'number' ? `${cityForecast.temperature2m.toFixed(1)} °C` : 'Unavailable'}
                {cityForecast.retrievedAt instanceof Date && ` · Retrieved ${formatIstTimestamp(cityForecast.retrievedAt)}`}
              </span>
            ) : (
              <span className="muted-inline">Weather forecast currently unavailable</span>
            )}
          </div>
          <div className="row wrap-actions">
            <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer" className="source-link">
              Source: Open-Meteo
            </a>
            <button type="button" className="secondary compact-btn" onClick={onRefreshWeather} disabled={weatherStatus === 'loading'}>
              <Icon name="refresh" size={13} /> Refresh forecast
            </button>
            <button type="button" className="secondary compact-btn" onClick={() => setShowWhyOrder(v => !v)}>
              {showWhyOrder ? 'Hide ranking rules' : 'Why this order & freshness rules'}
            </button>
          </div>
        </div>

        {isAwsMode && (
          <div className="live-aws-strip">
            <div className="row wrap-actions">
              <span className="pill">Live AWS Connected</span>
              <span>
                {awsRequestsStatus === 'loading' && 'Loading live requests…'}
                {awsRequestsStatus === 'ready' && (
                  <>
                    <b>{liveAwsRequests.length}</b> open AWS request{liveAwsRequests.length === 1 ? '' : 's'} · <b>{awsLedger?.free ?? 0}</b> free at AWS collection points · <b>{awsLedger?.reserved ?? 0}</b> reserved for live missions
                  </>
                )}
                {awsRequestsStatus === 'error' && 'Could not load live requests right now.'}
              </span>
            </div>
            {onRefreshAws && (
              <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={onRefreshAws}>
                <Icon name="refresh" size={13} /> {awsBusy ? 'Refreshing…' : 'Refresh AWS'}
              </button>
            )}
          </div>
        )}

        {showWhyOrder && (
          <section className="why-order-panel" aria-label="Why this order explanation">
            <div className="row section-title">
              <div>
                <strong>Why this order</strong>
                <p>Sites are ordered in four explicit tiers rather than a hidden formula. You can also move any site manually.</p>
              </div>
              {isManualOrder && (
                <button type="button" className="secondary compact-btn" onClick={handleResetOrder}>
                  Restore tier order
                </button>
              )}
            </div>
            <ol className="tier-list">
              <li><b>Tier 1 · Verified &amp; fresh:</b> Verified reports under {demoState.thresholds.freshHours} h come first.</li>
              <li><b>Tier 2 · Exposure:</b> Outdoors ranks ahead of Partially sheltered, then Indoors.</li>
              <li><b>Tier 3 · People lacking blankets:</b> Higher unmet count ranks ahead.</li>
              <li><b>Tier 4 · Overnight forecast low:</b> Colder 18:00–08:00 IST low breaks ties; weather never alters counts.</li>
            </ol>
            <div className="threshold-bar">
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
            </div>
          </section>
        )}
      </div>

      <div className="site-rank-list">
        {rows.map((row, index) => {
          const { site, latestObs, freshness, request, awsRequest, needCount, couldCover, unmet } = row
          const coverPct = needCount > 0 ? Math.min(100, (couldCover / needCount) * 100) : 0
          const hasAwsMismatch = isAwsMode && awsRequest && latestObs && latestObs.peopleLacking !== awsRequest.outstandingQuantity
          const hasDemoMismatch = !isAwsMode && latestObs && request && request.status !== 'Closed' && latestObs.peopleLacking !== request.needed

          return (
            <article key={site.id} className="card site-rank-card">
              <div className="site-rank-main">
                <div className="site-rank-badge-col">
                  <span className="rank-number" aria-label={`Rank ${index + 1}`}>#{index + 1}</span>
                  <div className="rank-move-btns">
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
                  </div>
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
                          {awsRequest ? `AWS Request: ${awsRequest.requestedQuantity}` : 'No AWS request yet'}
                        </span>
                      )}
                      <span className="pill neutral-pill">{isAwsMode ? 'Fictional site' : 'Demo observation'}</span>
                    </div>
                  </div>

                  <div className="site-status-chips">
                    <span className={latestObs?.verification === 'Verified' ? 'pill' : 'pill warning'}>
                      {latestObs?.verification ?? 'Unverified'}
                    </span>
                    <span className={freshnessPillClass(freshness?.bucket)}>
                      {freshness ? `${freshness.bucket} · ${freshness.label}` : 'Stale · no observation'}
                    </span>
                    <span className={exposureBadgeClass(latestObs?.exposure)}>
                      {latestObs?.exposure ?? 'Exposure unknown'}
                    </span>
                    <span className="pill cobalt">
                      Overnight low: {forecastLow !== null ? `${forecastLow.toFixed(1)} °C` : 'Unavailable'}
                    </span>
                    {hasAwsMismatch && (
                      <span className="pill warning">
                        Observation {latestObs.peopleLacking} vs AWS request {awsRequest.requestedQuantity}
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
                      <b>{latestObs?.peopleLacking ?? '—'}</b>
                      <span>lacking (field report)</span>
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
                            <span>AWS Need <b>{awsRequest.requestedQuantity}</b> · mission coverage <b>{awsRequest.activeCoverageQuantity}</b> · <b>{freeInAwsTotal}</b> free in AWS · <b className={awsRequest.uncoveredQuantity > 0 ? 'shortage-badge' : 'covered-badge'}>{awsRequest.uncoveredQuantity} uncovered</b></span>
                          ) : (
                            <span>No live AWS request open · <b>{freeInAwsTotal}</b> free in AWS inventory</span>
                          )
                        ) : (
                          <span>Need <b>{needCount}</b> · could cover <b>{couldCover}</b> · <b className={unmet > 0 ? 'shortage-badge' : 'covered-badge'}>{unmet} unmet</b></span>
                        )}
                        <span className="click-hint">Click to inspect math</span>
                      </div>
                    </button>
                  </div>

                  {coverageSiteRow?.site.id === site.id && (
                    <div className="explain-box" role="region" aria-label="Coverage explanation">
                      <b>How these figures are calculated for {site.area}:</b>
                      {isAwsMode ? (
                        awsRequest ? (
                          <p>
                            Live AWS request asks for <b>{awsRequest.requestedQuantity}</b> blankets (status: {awsRequest.status}), with <b>{awsRequest.activeCoverageQuantity}</b> assigned to live missions, <b>{awsRequest.deliveredQuantity}</b> delivered, and <b>{awsRequest.uncoveredQuantity}</b> uncovered. Live AWS collection points currently hold <b>{freeInAwsTotal}</b> unassigned free blankets (untagged legacy collection points).
                          </p>
                        ) : (
                          <p>
                            No live AWS relief request has been created at {site.area} yet. Open this site to submit a persistent AWS request even when free AWS inventory is 0.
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
                    Open site detail <Icon name="arrowRight" size={15} />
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
