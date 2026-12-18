import { useState } from 'react'
import { Icon } from './Art'
import { CITIES, getCity, getReliefSite, reliefSitesInCity } from './geography'
import { classifyForecastHour, forecastForPlace, forecastTiming, overnightMinimumForPlace } from './forecast'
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

function CityWeatherContext({ placeId, cityName, forecasts, weatherStatus, now, onOpenWeather }) {
  const forecast = forecastForPlace(placeId, forecasts)
  const timing = forecast ? forecastTiming({ hourlyTime: forecast.hourlyTime, retrievedAt: forecast.retrievedAt, now }) : null
  const hourKind = forecast?.hourlyTime ? classifyForecastHour(forecast.hourlyTime, now) : null
  const overnight = forecast ? overnightMinimumForPlace(placeId, forecasts, { on: now }) : null

  return (
    <aside className="city-weather-box" aria-label={`Weather forecast for ${cityName}`}>
      <div className="row">
        <div>
          <span className="pill weather-source-pill">Source: Open-Meteo · Forecast only</span>
          {forecast?.available && timing?.outdated && (
            <span className="pill warning">Outdated forecast · Refresh Weather</span>
          )}
        </div>
        {onOpenWeather && (
          <button type="button" className="secondary compact-btn" onClick={onOpenWeather}>
            Full weather tab
          </button>
        )}
      </div>

      {weatherStatus === 'loading' && !forecast && (
        <p>Loading Open-Meteo forecast for {cityName}…</p>
      )}
      {weatherStatus !== 'loading' && (!forecast || !forecast.available) && (
        <p>Open-Meteo forecast for {cityName} is currently unavailable.</p>
      )}
      {forecast?.available && (
        <>
          <p>
            <b>{cityName}</b>: {timing?.outdated
              ? `Outdated reading from ${forecast.hourlyTimeLabel ?? 'earlier'} — refresh the Weather tab for current readings.`
              : `Temp ${formatTemp(forecast.temperature2m, forecast.units?.temperature2m)} · Feels like ${formatTemp(forecast.apparentTemperature, forecast.units?.apparentTemperature)}`}
          </p>
          <small>
            Valid {forecast.hourlyTimeLabel ?? 'time unavailable'} ({forecastHourTag(hourKind)})
            {forecast.retrievedAt instanceof Date && ` · Retrieved ${formatIstTimestamp(forecast.retrievedAt)}`}
            {overnight && ` · Overnight 18:00–08:00 IST low: ${formatTemp(overnight.minimum, forecast.units?.temperature2m)} (${overnight.samples}/${overnight.expectedSamples} hrs${overnight.complete ? '' : ', partial'})`}
          </small>
        </>
      )}
      <small>Weather forecasts inform coordinator review only and are never confirmed field observations.</small>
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

  return (
    <section className="card panel relief-section" aria-labelledby="relief-sites-heading">
      <div className="row section-title">
        <div>
          <h2 id="relief-sites-heading">Relief sites &amp; requests</h2>
          <p>Select Delhi or Mumbai to review site needs, create persistent requests, and reserve eligible blanket bundles.</p>
        </div>
        <div className="city-switch" role="group" aria-label="Relief city filter">
          {CITIES.map(entry => (
            <button
              key={entry.id}
              type="button"
              className={city.id === entry.id ? '' : 'secondary'}
              aria-pressed={city.id === entry.id}
              onClick={() => handleCityChange(entry.id)}
            >
              {entry.name}
            </button>
          ))}
        </div>
      </div>

      <CityWeatherContext
        placeId={selectedSite.id}
        cityName={city.name}
        forecasts={forecasts}
        weatherStatus={weatherStatus}
        now={now}
        onOpenWeather={onOpenWeather}
      />

      {requestsState.status === 'loading' && (
        <p className="notice" role="status">Loading persisted relief requests…</p>
      )}
      {(requestsState.status === 'unavailable' || requestsState.status === 'error') && (
        <div className="notice warning" role="alert">
          <b>Relief request service unavailable.</b> {requestsState.error} Existing missions and volunteer inventory below remain accessible.
        </div>
      )}

      <div className="site-cards-grid">
        {citySites.map(site => {
          const req = requestsBySite.get(site.id)
          const isSelected = selectedSite.id === site.id
          return (
            <article
              key={site.id}
              className={'site-summary-card' + (isSelected ? ' selected' : '')}
            >
              <div className="row">
                <div>
                  <h3>{site.name}</h3>
                  <small>{site.city}</small>
                </div>
                <span className={'pill' + (req ? '' : ' neutral-pill')}>
                  {req ? `${req.status} · v${req.version}` : 'No active request'}
                </span>
              </div>

              {req ? (
                <dl className="request-metrics">
                  <div><dt>Requested</dt><dd>{req.requestedQuantity}</dd></div>
                  <div><dt>Active coverage</dt><dd>{req.activeCoverageQuantity}</dd></div>
                  <div><dt>Delivered</dt><dd>{req.deliveredQuantity}</dd></div>
                  <div><dt>Uncovered</dt><dd><b>{req.uncoveredQuantity}</b></dd></div>
                </dl>
              ) : (
                <p className="site-empty-note">No active request recorded at this site.</p>
              )}

              {req && (
                <div className="site-meta-lines">
                  <small>Evidence: {formatEvidenceStatus(req.evidenceStatus)}</small>
                  <small>Last recorded: {formatIstTimestamp(new Date(req.createdAt)) ?? req.createdAt}</small>
                </div>
              )}

              <button
                type="button"
                className={isSelected ? 'secondary' : ''}
                onClick={() => openSite(site.id)}
              >
                {isSelected ? 'Selected site' : req ? 'Open request' : 'Open site'}
              </button>
            </article>
          )
        })}
      </div>

      <div className="site-detail-panel" aria-live="polite">
        <div className="row">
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
              <Icon name="refresh" size={14} /> Refresh site &amp; bundles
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

        {!requestsReady ? (
          <p className="notice warning">
            Cannot create or link relief requests while the request API is unavailable.
          </p>
        ) : !selectedRequest ? (
          <form className="request-form" onSubmit={submitRequest}>
            <h4>Create persistent relief request</h4>
            <p>
              No active request exists at {selectedSite.name}. Creating a request saves need independently of current blanket inventory.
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
            <small>
              Recorded with evidence status <b>Coordinator-entered (not independently verified)</b> and stable operation ID <code>{activeClientRequestId ?? 'pending'}</code>.
            </small>
            <button type="submit" disabled={locked || !draftCheck.valid}>
              {busy ? 'Saving request…' : 'Create relief request'}
            </button>
          </form>
        ) : (
          <div className="open-request-detail">
            <div className="row">
              <h4>Active request · {selectedRequest.requestId}</h4>
              <span className="pill">{selectedRequest.status} · v{selectedRequest.version}</span>
            </div>
            <p>
              One active request per site is already open. Requested: <b>{selectedRequest.requestedQuantity}</b> · Active coverage: <b>{selectedRequest.activeCoverageQuantity}</b> · Delivered: <b>{selectedRequest.deliveredQuantity}</b> · Uncovered: <b>{selectedRequest.uncoveredQuantity}</b> blankets.
            </p>
            <small>
              Evidence: {formatEvidenceStatus(selectedRequest.evidenceStatus)} · Last recorded: {formatIstTimestamp(new Date(selectedRequest.createdAt)) ?? selectedRequest.createdAt}
            </small>

            {selectedRequest.uncoveredQuantity === 0 ? (
              <p className="notice">
                This request currently has 0 uncovered blankets. Cancel an unclaimed mission below if you need to reallocate coverage.
              </p>
            ) : (
              <div className="linked-mission-builder">
                <h4>Create request-linked mission</h4>
                <p>
                  Select available physical blanket bundles to reserve against <b>{selectedSite.name}</b> (uncovered demand: <b>{selectedRequest.uncoveredQuantity}</b> blankets, request v{selectedRequest.version}).
                </p>

                {bundles.length === 0 ? (
                  <p className="notice warning">
                    No eligible blanket bundles are currently available ({totalAvailableBlankets} blankets free). Existing physical bundles may be reserved or committed to active missions (such as the historical <code>park</code> mission). Cancel an unclaimed mission under Mission progress to release supplies.
                  </p>
                ) : (
                  <>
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
                      Creates a DRAFT mission and atomically reserves the selected bundles. Coordinator approval under Mission progress is still required before volunteers can claim them.
                    </small>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
