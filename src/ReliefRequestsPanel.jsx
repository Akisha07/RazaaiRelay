import { useState } from 'react'
import { Icon } from './Art'
import {
  CITIES,
  COLLECTION_POINTS,
  getCity,
  getReliefSite,
  rankByProximity,
  reliefSitesInCity,
} from './geography'
import {
  classifyForecastHour,
  forecastForPlace,
  forecastTiming,
  overnightMinimumForPlace,
} from './forecast'
import { freshnessHours } from './assessment'
import { formatIstTimestamp } from './weather'
import {
  MAX_REQUEST_QUANTITY,
  formatEvidenceStatus,
  selectedCoverage,
  validateLinkedMissionSelection,
  validateRequestDraft,
} from './operations'

function newOperationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'op-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
}

function formatTemp(value, unit = '°C') {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toFixed(1)} ${unit}`
    : 'Unavailable'
}

function forecastHourTag(kind) {
  if (kind === 'current') return 'Current hour'
  if (kind === 'past') return 'Past hour'
  if (kind === 'future') return 'Upcoming hour'
  return 'Time unconfirmed'
}

function requestFreshness(createdAt, now) {
  const parsed = Date.parse(createdAt)
  const reference = Number.isFinite(now) ? now : parsed
  if (!Number.isFinite(parsed) || !Number.isFinite(reference)) {
    return { label: 'Timestamp unavailable', stale: false }
  }
  const ageHours = Math.max(0, Math.floor((reference - parsed) / 3600000))
  const stale = ageHours >= freshnessHours
  return {
    label: ageHours === 0
      ? 'Recorded <1 hr ago'
      : `${ageHours} hr${ageHours === 1 ? '' : 's'} old${stale ? ` (>= ${freshnessHours}h · review recommended)` : ''}`,
    stale,
  }
}

function CityWeatherBanner({ placeId, city, forecasts, weatherStatus, now, onOpenWeather }) {
  const forecast = forecastForPlace(placeId, forecasts)
  const timing = forecast ? forecastTiming({ hourlyTime: forecast.hourlyTime, retrievedAt: forecast.retrievedAt, now }) : null
  const hourKind = forecast?.hourlyTime ? classifyForecastHour(forecast.hourlyTime, now) : null
  const overnight = forecast ? overnightMinimumForPlace(placeId, forecasts, { on: now }) : null

  return (
    <aside className="city-weather-box" aria-label={`Live Open-Meteo weather context for ${city.name}`}>
      <div className="city-weather-top">
        <div className="city-weather-pills">
          <span className="pill weather-source-pill">
            <Icon name="thermometer" size={13} /> Open-Meteo · Live Forecast ({city.name})
          </span>
          <span className="pill neutral-pill">Never confirmed field observation</span>
          {forecast?.available && timing?.outdated && (
            <span className="pill warning">Outdated forecast · Refresh Weather</span>
          )}
        </div>
        {onOpenWeather && (
          <button type="button" className="secondary compact-btn" onClick={onOpenWeather}>
            Full forecast
          </button>
        )}
      </div>

      {weatherStatus === 'loading' && !forecast && (
        <p className="city-weather-foot">Fetching live Open-Meteo weather telemetry for {city.name}…</p>
      )}
      {weatherStatus !== 'loading' && (!forecast || !forecast.available) && (
        <p className="city-weather-foot">Open-Meteo forecast for {city.name} is currently unavailable. Refresh Weather to retry.</p>
      )}
      {forecast?.available && (
        <>
          <div className="city-weather-stats">
            <div className="telemetry-cell">
              <small>Temp (2m)</small>
              <b>{timing?.outdated ? 'Outdated' : formatTemp(forecast.temperature2m, forecast.units?.temperature2m)}</b>
            </div>
            <div className="telemetry-cell">
              <small>Feels like</small>
              <b>{timing?.outdated ? 'Outdated' : formatTemp(forecast.apparentTemperature, forecast.units?.apparentTemperature)}</b>
            </div>
            <div className="telemetry-cell">
              <small>Overnight 18:00–08:00 IST</small>
              <b>{overnight ? formatTemp(overnight.minimum, forecast.units?.temperature2m) : 'Unavailable'}</b>
            </div>
            <div className="telemetry-cell">
              <small>Forecast valid time</small>
              <b>{forecast.hourlyTimeLabel ?? 'Unavailable'}</b>
            </div>
          </div>
          <div className="city-weather-foot">
            Status: {forecastHourTag(hourKind)}
            {forecast.retrievedAt instanceof Date && ` · Retrieved ${formatIstTimestamp(forecast.retrievedAt)}`}
            {overnight && ` · Overnight min uses ${overnight.samples}/${overnight.expectedSamples} hourly samples${overnight.complete ? '' : ' (partial)'}`}
          </div>
        </>
      )}
    </aside>
  )
}

export function ReliefRequestsPanel({
  requestsState,
  bundles,
  inventory,
  forecasts,
  weatherStatus,
  now,
  busy,
  stale,
  onSelectSite,
  onCreateRequest,
  onCreateLinkedMission,
  onRefresh,
  onOpenWeather,
  onOpenAssessment,
}) {
  const [cityId, setCityId] = useState('delhi')
  const [selectedSiteId, setSelectedSiteId] = useState('delhi-chandni-chowk')
  const [quantityInput, setQuantityInput] = useState('')
  const [draftOperation, setDraftOperation] = useState(() => ({
    siteId: 'delhi-chandni-chowk',
    quantity: '',
    clientRequestId: newOperationId(),
  }))
  const [selectedTaskIds, setSelectedTaskIds] = useState([])
  const [panelFeedback, setPanelFeedback] = useState(null)

  const city = getCity(cityId) ?? CITIES[0]
  const citySites = reliefSitesInCity(city.id)
  const selectedSite = getReliefSite(selectedSiteId) ?? citySites[0]
  const requestsBySite = new Map(requestsState.items.map(item => [item.siteId, item]))
  const selectedRequest = requestsBySite.get(selectedSite.id) ?? null

  const locked = busy || stale
  const requestsReady = requestsState.status === 'ready'
  const draftCheck = validateRequestDraft(selectedSite.id, quantityInput)
  const activeClientRequestId =
    draftOperation.siteId === selectedSite.id && draftOperation.quantity === quantityInput.trim()
      ? draftOperation.clientRequestId
      : null

  const pointName = pointId => inventory.find(point => point.id === pointId)?.name ?? pointId
  const totalAvailableBlankets = bundles.reduce((sum, bundle) => sum + bundle.blankets, 0)
  const selectionCheck = validateLinkedMissionSelection(selectedRequest, bundles, selectedTaskIds)
  const currentSelectedCoverage = selectedCoverage(bundles, selectedTaskIds)
  const nearestRegionalHubs = rankByProximity(selectedSite, COLLECTION_POINTS)

  const flowSteps = [
    { num: 1, label: city.name, status: 'done' },
    { num: 2, label: selectedSite.name, status: 'done' },
    {
      num: 3,
      label: selectedRequest ? `${selectedRequest.requestedQuantity} needed` : 'Record need',
      status: selectedRequest ? 'done' : 'active',
    },
    {
      num: 4,
      label: totalAvailableBlankets > 0 ? `${totalAvailableBlankets} free` : '0 free stock',
      status: selectedRequest && selectedRequest.uncoveredQuantity > 0 && bundles.length > 0 ? 'active' : 'pending',
    },
    {
      num: 5,
      label: selectedTaskIds.length > 0 ? 'Draft ready' : 'Link mission',
      status: selectionCheck.valid ? 'active' : 'pending',
    },
  ]

  function handleCityChange(nextCityId) {
    setCityId(nextCityId)
    const firstSite = reliefSitesInCity(nextCityId)[0]
    if (firstSite) {
      openSite(firstSite.id)
    }
  }

  function openSite(siteId) {
    setSelectedSiteId(siteId)
    setSelectedTaskIds([])
    setPanelFeedback(null)
    setQuantityInput('')
    setDraftOperation({ siteId, quantity: '', clientRequestId: newOperationId() })
    onSelectSite?.(siteId)
  }

  function handleQuantityChange(nextValue) {
    setQuantityInput(nextValue)
    setPanelFeedback(null)
    const trimmed = nextValue.trim()
    setDraftOperation(prev => {
      if (prev.siteId === selectedSite.id && prev.quantity === trimmed) return prev
      return { siteId: selectedSite.id, quantity: trimmed, clientRequestId: newOperationId() }
    })
  }

  async function submitRequest(event) {
    event.preventDefault()
    if (!draftCheck.valid || locked || !requestsReady) return
    const opId = activeClientRequestId ?? newOperationId()
    if (!activeClientRequestId) {
      setDraftOperation({ siteId: selectedSite.id, quantity: quantityInput.trim(), clientRequestId: opId })
    }
    const result = await onCreateRequest({
      siteId: selectedSite.id,
      requestedQuantity: draftCheck.quantity,
      clientRequestId: opId,
    })
    if (result?.ok) {
      setQuantityInput('')
      setDraftOperation({ siteId: selectedSite.id, quantity: '', clientRequestId: newOperationId() })
      setPanelFeedback({ tone: 'ok', text: result.message, canRetry: false })
    } else if (result) {
      setPanelFeedback({
        tone: 'warn',
        text: result.message,
        canRetry: Boolean(result.uncertain),
      })
      if (!result.uncertain) {
        setDraftOperation({ siteId: selectedSite.id, quantity: quantityInput.trim(), clientRequestId: newOperationId() })
      }
    }
  }

  async function retrySameRequest() {
    if (!draftCheck.valid || locked || !requestsReady || !activeClientRequestId) return
    const result = await onCreateRequest({
      siteId: selectedSite.id,
      requestedQuantity: draftCheck.quantity,
      clientRequestId: activeClientRequestId,
    })
    if (result?.ok) {
      setQuantityInput('')
      setDraftOperation({ siteId: selectedSite.id, quantity: '', clientRequestId: newOperationId() })
      setPanelFeedback({ tone: 'ok', text: result.message, canRetry: false })
    } else if (result) {
      setPanelFeedback({ tone: 'warn', text: result.message, canRetry: Boolean(result.uncertain) })
    }
  }

  function toggleTask(taskId) {
    setPanelFeedback(null)
    setSelectedTaskIds(current => (
      current.includes(taskId) ? current.filter(id => id !== taskId) : [...current, taskId]
    ))
  }

  async function submitLinkedMission() {
    if (!selectionCheck.valid || locked) return
    const result = await onCreateLinkedMission({
      request: selectedRequest,
      selectedTaskIds,
    })
    setSelectedTaskIds([])
    if (result?.ok) {
      setPanelFeedback({ tone: 'ok', text: result.message, canRetry: false })
    } else if (result) {
      setPanelFeedback({ tone: 'warn', text: result.message, canRetry: false })
    }
  }

  const reqFreshness = selectedRequest ? requestFreshness(selectedRequest.createdAt, now) : null
  const requestedQty = selectedRequest?.requestedQuantity ?? 0
  const deliveredPct = requestedQty > 0 ? Math.min(100, (selectedRequest.deliveredQuantity / requestedQty) * 100) : 0
  const activePct = requestedQty > 0 ? Math.min(100 - deliveredPct, (selectedRequest.activeCoverageQuantity / requestedQty) * 100) : 0

  return (
    <section className="card panel relief-section" aria-labelledby="relief-sites-heading">
      <div className="city-toolbar">
        <div>
          <h2 id="relief-sites-heading">Location-First Relief Dispatch</h2>
          <p>Move from city forecast and site need to eligible physical bundle reservation and coordinator mission approval.</p>
        </div>
        <div className="city-switch" role="group" aria-label="Relief city filter">
          {CITIES.map(entry => {
            const count = reliefSitesInCity(entry.id).filter(site => requestsBySite.has(site.id)).length
            return (
              <button
                key={entry.id}
                type="button"
                className={city.id === entry.id ? '' : 'secondary'}
                aria-pressed={city.id === entry.id}
                onClick={() => handleCityChange(entry.id)}
              >
                {entry.name} ({count}/3 open)
              </button>
            )
          })}
        </div>
      </div>

      <ol className="flow-stepper" aria-label="Dispatch workflow progress" style={{ listStyle: 'none', paddingLeft: '10px' }}>
        {flowSteps.map(step => (
          <li key={step.num} className={'flow-step ' + step.status}>
            <span className="step-num">{step.num}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      <CityWeatherBanner
        placeId={selectedSite.id}
        city={city}
        forecasts={forecasts}
        weatherStatus={weatherStatus}
        now={now}
        onOpenWeather={onOpenWeather}
      />

      {requestsState.status === 'loading' && (
        <p className="notice" role="status">Loading persisted relief requests from DynamoDB…</p>
      )}
      {(requestsState.status === 'unavailable' || requestsState.status === 'error') && (
        <div className="notice warning" role="alert">
          <b>Relief request service unavailable.</b> {requestsState.error} Existing mission progress and inventory remain accessible below.
        </div>
      )}

      <div className="site-cards-grid">
        {citySites.map(site => {
          const req = requestsBySite.get(site.id)
          const isSelected = selectedSite.id === site.id
          const siteDeliveredPct = req && req.requestedQuantity > 0
            ? Math.min(100, (req.deliveredQuantity / req.requestedQuantity) * 100) : 0
          const siteActivePct = req && req.requestedQuantity > 0
            ? Math.min(100 - siteDeliveredPct, (req.activeCoverageQuantity / req.requestedQuantity) * 100) : 0

          return (
            <article
              key={site.id}
              className={'site-summary-card' + (isSelected ? ' selected' : '')}
            >
              <div className="row">
                <div>
                  <h3>{site.name}</h3>
                  <small>{site.city} · ~1 km locality centre</small>
                </div>
                <span className={'pill' + (req ? ' cobalt' : ' neutral-pill')}>
                  {req ? `${req.status} · v${req.version}` : 'No active request'}
                </span>
              </div>

              {req ? (
                <>
                  <div className="coverage-bar-wrap">
                    <div className="coverage-bar-track" aria-hidden="true">
                      <div className="coverage-bar-delivered" style={{ width: `${siteDeliveredPct}%` }} />
                      <div className="coverage-bar-active" style={{ width: `${siteActivePct}%` }} />
                    </div>
                    <div className="coverage-bar-caption">
                      <span>{req.activeCoverageQuantity + req.deliveredQuantity}/{req.requestedQuantity} covered</span>
                      <span className={req.uncoveredQuantity > 0 ? 'shortage-badge' : 'covered-badge'}>
                        {req.uncoveredQuantity > 0 ? `${req.uncoveredQuantity} short` : 'Fully covered'}
                      </span>
                    </div>
                  </div>
                  <dl className="request-metrics">
                    <div><dt>Requested</dt><dd>{req.requestedQuantity}</dd></div>
                    <div><dt>Active coverage</dt><dd>{req.activeCoverageQuantity}</dd></div>
                    <div><dt>Delivered</dt><dd>{req.deliveredQuantity}</dd></div>
                    <div><dt>Uncovered</dt><dd className={req.uncoveredQuantity > 0 ? 'warn-num' : ''}>{req.uncoveredQuantity}</dd></div>
                  </dl>
                  <div className="site-meta-lines">
                    <small>Evidence: {formatEvidenceStatus(req.evidenceStatus)}</small>
                    <small>Recorded: {formatIstTimestamp(new Date(req.createdAt)) ?? req.createdAt}</small>
                  </div>
                </>
              ) : (
                <p className="site-empty-note">No persistent request is currently open at {site.name}. Select this site to record need.</p>
              )}

              <button
                type="button"
                className={isSelected ? 'secondary' : ''}
                onClick={() => openSite(site.id)}
              >
                {isSelected ? 'Selected relief site' : req ? 'Inspect & assign stock' : 'Select & record need'}
              </button>
            </article>
          )
        })}
      </div>

      <div className="site-detail-panel" aria-live="polite">
        <div className="site-detail-head">
          <div>
            <h3>{selectedSite.name}, {selectedSite.city}</h3>
            <small>
              {selectedSite.latitude.toFixed(4)}° N, {selectedSite.longitude.toFixed(4)}° E · {selectedSite.coordinateSource}
            </small>
          </div>
          {requestsReady && (
            <button
              type="button"
              className="secondary compact-btn"
              disabled={busy}
              onClick={() => {
                setPanelFeedback(null)
                onSelectSite?.(selectedSite.id)
              }}
            >
              <Icon name="refresh" size={14} /> Refresh site &amp; stock
            </button>
          )}
        </div>

        {panelFeedback && (
          <div className={'notice' + (panelFeedback.tone === 'warn' ? ' warning' : '')} role="status">
            {panelFeedback.text}
            {panelFeedback.canRetry && activeClientRequestId && (
              <div className="retry-row">
                <button type="button" disabled={locked} onClick={retrySameRequest}>
                  Retry same request
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => onRefresh?.()}>
                  Check server state
                </button>
              </div>
            )}
          </div>
        )}

        <div className="site-workbench">
          <div className="workbench-col">
            <h4>3. Relief Need &amp; Evidence Status</h4>
            {!requestsReady ? (
              <p className="notice warning">
                Cannot inspect or create relief requests while the request API is unavailable.
              </p>
            ) : !selectedRequest ? (
              <form className="request-form" onSubmit={submitRequest}>
                <p>
                  No active request exists at <b>{selectedSite.name}</b>. Creating a request persists demand in AWS DynamoDB independently of currently available blankets.
                </p>
                <label>
                  Blankets requested (1–100,000)
                  <input
                    type="number"
                    required
                    min={1}
                    max={MAX_REQUEST_QUANTITY}
                    step={1}
                    inputMode="numeric"
                    placeholder="e.g. 40"
                    value={quantityInput}
                    disabled={busy}
                    onChange={event => handleQuantityChange(event.target.value)}
                  />
                </label>
                {quantityInput.trim() !== '' && !draftCheck.valid && (
                  <p className="field-error" role="alert">{draftCheck.error}</p>
                )}
                <div className="evidence-box">
                  <div className="row">
                    <span className="pill warning">Evidence: Coordinator-entered</span>
                    <span className="pill neutral-pill">Idempotent operation ID</span>
                  </div>
                  <small>
                    Saved as <b>{formatEvidenceStatus('COORDINATOR_ENTERED')}</b> using operation key <code>{activeClientRequestId ?? 'pending'}</code> so retries never duplicate requests.
                  </small>
                </div>
                <button type="submit" disabled={locked || !draftCheck.valid}>
                  {busy ? 'Saving request…' : 'Create relief request'}
                </button>
              </form>
            ) : (
              <div className="open-request-detail">
                <div className="row">
                  <span className="pill cobalt">Active Request · {selectedRequest.status} · v{selectedRequest.version}</span>
                  <span className={'pill' + (selectedRequest.uncoveredQuantity > 0 ? ' warning' : '')}>
                    {selectedRequest.uncoveredQuantity > 0
                      ? `${selectedRequest.uncoveredQuantity} uncovered`
                      : 'No uncovered shortage'}
                  </span>
                </div>

                <div className="coverage-bar-wrap">
                  <div className="coverage-bar-track" aria-hidden="true">
                    <div className="coverage-bar-delivered" style={{ width: `${deliveredPct}%` }} />
                    <div className="coverage-bar-active" style={{ width: `${activePct}%` }} />
                  </div>
                  <div className="coverage-bar-caption">
                    <span>Requested: <b>{selectedRequest.requestedQuantity}</b> · Active coverage: <b>{selectedRequest.activeCoverageQuantity}</b> · Delivered: <b>{selectedRequest.deliveredQuantity}</b></span>
                  </div>
                </div>

                <div className="evidence-box">
                  <div className="row">
                    <span className="pill warning">{formatEvidenceStatus(selectedRequest.evidenceStatus)}</span>
                    <span className={'pill ' + (reqFreshness.stale ? 'warning' : 'neutral-pill')}>
                      <Icon name="clock" size={12} /> {reqFreshness.label}
                    </span>
                  </div>
                  <small>
                    Request ID: <code>{selectedRequest.requestId}</code> · Recorded {formatIstTimestamp(new Date(selectedRequest.createdAt)) ?? selectedRequest.createdAt}.
                  </small>
                  <small>
                    Note: Volunteer hub collection does not increment Delivered quantity. Delivered counts reflect verified beneficiary handoff only.
                  </small>
                </div>
              </div>
            )}

            <div className="hub-proximity-box">
              <div className="row">
                <small><b>Reference hubs near {selectedSite.name}</b> (straight-line km)</small>
                {onOpenAssessment && (
                  <button type="button" className="secondary compact-btn" onClick={onOpenAssessment}>
                    Field assessment guide
                  </button>
                )}
              </div>
              <ul className="hub-proximity-list">
                {nearestRegionalHubs.slice(0, 2).map(entry => (
                  <li key={entry.place.id}>
                    <span>{entry.place.name} ({entry.sameCity ? 'same city' : entry.place.city})</span>
                    <b>{entry.km.toFixed(1)} km</b>
                  </li>
                ))}
              </ul>
              <small>
                Simulated regional hubs shown for distance reference only; live AWS stock resides at pilot collection points shown in Inventory. Vulnerable age-group &amp; exposure rules are in Field Assessment.
              </small>
            </div>
          </div>

          <div className="workbench-col">
            <div className="row">
              <h4>4. Available Inventory &amp; 5. Draft Mission</h4>
              <span className={'pill' + (bundles.length > 0 ? '' : ' warning')}>
                {totalAvailableBlankets} blanket{totalAvailableBlankets === 1 ? '' : 's'} free
              </span>
            </div>

            {!requestsReady ? (
              <p className="notice warning">Waiting for relief request service availability.</p>
            ) : !selectedRequest ? (
              <div className="empty">
                <Icon name="box" size={26} />
                <b>Record site need first</b>
                <p>Submit a persistent blanket request for {selectedSite.name} on the left before matching physical bundles.</p>
              </div>
            ) : selectedRequest.uncoveredQuantity === 0 ? (
              <p className="notice">
                This request currently has <b>0 uncovered blankets</b>. Cancel an unclaimed mission below under Mission Progress if you need to reallocate supplies.
              </p>
            ) : bundles.length === 0 ? (
              <div className="notice warning">
                <b>0 unassigned blanket bundles available</b>
                <p>
                  All existing registered pilot bundles are reserved or committed to active missions (such as the historical <code>park</code> mission). Review <b>Mission progress</b> below if an unclaimed mission should be released.
                </p>
              </div>
            ) : (
              <div className="linked-mission-builder">
                <p>
                  Select individual physical bundles for <b>{selectedSite.name}</b> (uncovered demand: <b>{selectedRequest.uncoveredQuantity}</b> blankets, request <code>v{selectedRequest.version}</code>).
                </p>

                <div className="bundle-checklist">
                  {bundles.map(bundle => {
                    const checked = selectedTaskIds.includes(bundle.taskId)
                    return (
                      <label key={bundle.taskId} className={'bundle-option' + (checked ? ' checked' : '')}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={() => toggleTask(bundle.taskId)}
                        />
                        <div>
                          <b>{bundle.blankets} blankets · {pointName(bundle.pointId)}</b>
                          <small>{bundle.taskId} / {bundle.bundleId} · Available &amp; unassigned</small>
                        </div>
                      </label>
                    )
                  })}
                </div>

                <div className="coverage-summary">
                  <span>Selected physical coverage: <b>{currentSelectedCoverage} blankets</b></span>
                  <span>
                    Remaining uncovered after draft: <b>{Math.max(0, selectedRequest.uncoveredQuantity - currentSelectedCoverage)} blankets</b>
                  </span>
                </div>

                {selectedTaskIds.length > 0 && !selectionCheck.valid && (
                  <p className="notice warning" role="alert">{selectionCheck.error}</p>
                )}

                <button
                  type="button"
                  disabled={locked || !selectionCheck.valid}
                  onClick={submitLinkedMission}
                >
                  {busy ? 'Reserving supplies…' : 'Create linked draft mission'}
                </button>
                <small>
                  Atomically reserves the selected bundles as a <b>DRAFT</b> mission. Approve the draft under <b>Mission Progress</b> below to release tasks to volunteers.
                </small>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
