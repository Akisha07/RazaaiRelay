import { useRef, useState } from 'react'
import { assess, exposures, freshnessHours, validateObservation } from './assessment'
import { CITIES } from './geography'
import { WEATHER_LINKS_BY_SITE_ID, getDistributionLocation } from './locations'
import { forecastTiming, overnightMinimum } from './forecast'
import { formatIstTimestamp } from './weather'
import { Icon } from './Art'
import './AssessmentSection.css'

function formatDemoCoordinates(demoLocation) {
  if (!demoLocation) return null
  return `${demoLocation.latitude.toFixed(4)}° N, ${demoLocation.longitude.toFixed(4)}° E`
}

function formatTemp(value, unit = '°C') {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toFixed(1)} ${unit}`
    : 'Unavailable'
}

function AssessmentWeather({ demoLocation, weatherContext, weatherStatus }) {
  const cityLabel = weatherContext.city ?? demoLocation?.demoCity ?? 'Unlinked city'
  const coords = formatDemoCoordinates(demoLocation)
  const coordsText = coords ? ` (${coords})` : ''

  if (weatherStatus === 'loading' && weatherContext.status !== 'linked') {
    return (
      <div className="assessment-weather">
        <small>
          Sample link: {cityLabel}{coordsText} · Loading Open-Meteo forecast…
        </small>
      </div>
    )
  }

  if (weatherContext.status === 'outdated') {
    return (
      <div className="assessment-weather assessment-weather-warn">
        <small>
          Sample link: {cityLabel}{coordsText} · Forecast outdated
          {weatherContext.validTimeLabel ? ` (${weatherContext.validTimeLabel})` : ''} · Source: {weatherContext.source}
        </small>
      </div>
    )
  }

  if (weatherContext.status !== 'linked') {
    return (
      <div className="assessment-weather assessment-weather-warn">
        <small>
          Sample link: {cityLabel}{coordsText} · Weather unavailable (no Open-Meteo link configured for {cityLabel} in active Delhi/Mumbai feed)
        </small>
      </div>
    )
  }

  const tempLabel = `${weatherContext.temperature2m.toFixed(1)} ${weatherContext.units.temperature2m}`
  const apparentLabel = weatherContext.apparentTemperature !== null
    ? `${weatherContext.apparentTemperature.toFixed(1)} ${weatherContext.units.apparentTemperature}`
    : 'Unavailable'
  const validLabel = weatherContext.validTimeLabel ?? 'Time unavailable'

  return (
    <div className="assessment-weather">
      <small>
        <b>Live Open-Meteo ({cityLabel})</b>{coordsText} · Temp {tempLabel} · Apparent {apparentLabel} · Valid {validLabel} · Source: {weatherContext.source}
      </small>
    </div>
  )
}

function ObservationEditor({ report, onSave }) {
  const dialog = useRef(null)
  const [error, setError] = useState('')
  const localTime = new Date(report.observedAt + 330 * 60000).toISOString().slice(0, 16)

  function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const updated = {
      locationId: report.locationId,
      location: report.location,
      unmet: Number(fields.get('unmet')),
      children: Number(fields.get('children')),
      older: Number(fields.get('older')),
      exposure: fields.get('exposure'),
      verified: fields.get('status') === 'Verified',
      observedAt: Date.parse(fields.get('time') + '+05:30'),
    }
    const now = Date.now()
    const message = validateObservation(updated, now)
    if (message) return setError(message)
    onSave(updated, now)
    dialog.current.close()
  }

  return <>
    <button
      type="button"
      className="secondary"
      aria-label={'Edit observation for ' + report.location}
      onClick={() => {
        setError('')
        dialog.current.querySelector('form').reset()
        dialog.current.showModal()
      }}
    >
      <Icon name="edit" size={15} /> Edit sample
    </button>
    <dialog ref={dialog} aria-label={'Edit observation for ' + report.location}>
      <h2>{report.location}</h2>
      <form key={JSON.stringify(report)} onSubmit={submit}>
        <label>People lacking adequate blankets
          <input type="number" name="unmet" required min="0" step="1" defaultValue={report.unmet} />
        </label>
        <small>Children 0–5 and adults 60+ must fit inside the unmet total above.</small>
        <div className="age-fields">
          <label>Children 0–5<input type="number" name="children" required min="0" step="1" defaultValue={report.children} /></label>
          <label>Adults 60+<input type="number" name="older" required min="0" step="1" defaultValue={report.older} /></label>
        </div>
        <label>Exposure<select name="exposure" defaultValue={report.exposure}>
          {exposures.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>Observed at (IST)<input type="datetime-local" required name="time" defaultValue={localTime} /></label>
        <label>Verification<select name="status" defaultValue={report.verified ? 'Verified' : 'Unverified'}>
          <option>Verified</option><option>Unverified</option>
        </select></label>
        {error && <div role="alert">{error}</div>}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => dialog.current.close()}>Cancel</button>
          <button type="submit">Save observation</button>
        </div>
      </form>
    </dialog>
  </>
}

export function AssessmentSection({ reports, now, save, forecasts, weatherStatus = 'ready', onRefreshWeather }) {
  return (
    <div className="assessment-stack">
      <section className="card city-watch-card" aria-labelledby="city-cold-watch">
        <div className="city-watch-head">
          <div>
            <div className="weather-title-row">
              <h2 id="city-cold-watch">Delhi &amp; Mumbai Live Thermal Context</h2>
              <span className="pill cobalt">Real Telemetry · Open-Meteo</span>
            </div>
            <p className="weather-subtitle">
              Real hourly forecast telemetry for the six canonical Delhi &amp; Mumbai relief sites. Weather readings never auto-create relief requests or change inventory allocations.
            </p>
          </div>
          {onRefreshWeather && (
            <button
              type="button"
              className="secondary weather-refresh"
              disabled={weatherStatus === 'loading'}
              onClick={onRefreshWeather}
            >
              <Icon name="refresh" size={15} />{weatherStatus === 'loading' ? 'Refreshing…' : 'Refresh Weather'}
            </button>
          )}
        </div>

        <div className="city-watch-grid">
          {CITIES.map(city => {
            const forecast = Array.isArray(forecasts) ? forecasts.find(entry => entry && entry.id === city.id) ?? null : null
            const timing = forecast ? forecastTiming({ hourlyTime: forecast.hourlyTime, retrievedAt: forecast.retrievedAt, now }) : null
            const overnight = forecast?.available ? overnightMinimum(forecast.hourlySeries, { on: now }) : null
            const available = Boolean(forecast?.available)
            return (
              <article key={city.id} className={'city-watch-item' + (!available ? ' unavailable' : '')}>
                <div className="row">
                  <div>
                    <h3>{city.name} ({city.state})</h3>
                    <small>{city.latitude.toFixed(4)}° N, {city.longitude.toFixed(4)}° E</small>
                  </div>
                  <span className={'pill' + (!available || timing?.outdated ? ' warning' : ' cobalt')}>
                    {!available ? 'Unavailable' : timing?.outdated ? 'Outdated forecast' : 'Fresh forecast'}
                  </span>
                </div>
                {available ? (
                  <>
                    <div className="city-watch-values">
                      <div>
                        <small>Temp (2m)</small>
                        <b>{timing?.outdated ? 'Outdated' : formatTemp(forecast.temperature2m, forecast.units?.temperature2m)}</b>
                      </div>
                      <div>
                        <small>Feels like</small>
                        <b>{timing?.outdated ? 'Outdated' : formatTemp(forecast.apparentTemperature, forecast.units?.apparentTemperature)}</b>
                      </div>
                      <div>
                        <small>Overnight low</small>
                        <b>{overnight ? formatTemp(overnight.minimum, forecast.units?.temperature2m) : 'Unavailable'}</b>
                      </div>
                    </div>
                    <small>
                      Valid {forecast.hourlyTimeLabel ?? 'unavailable'}
                      {forecast.retrievedAt instanceof Date && ` · Retrieved ${formatIstTimestamp(forecast.retrievedAt)}`}
                    </small>
                  </>
                ) : (
                  <small>{weatherStatus === 'loading' ? 'Fetching live Open-Meteo telemetry…' : 'Forecast currently unavailable.'}</small>
                )}
              </article>
            )
          })}
        </div>
      </section>

      <section className="card assessment" aria-labelledby="assessment-title">
        <div className="heading">
          <div className="weather-title-row">
            <h2 id="assessment-title">Field Observation &amp; Vulnerability Evaluator</h2>
            <span className="pill neutral-pill">Local Simulation Sample · {freshnessHours}h Freshness Rule</span>
          </div>
          <p>
            Demonstrates age-group prioritization (children 0–5, adults 60+), shelter exposure, IST timestamps, and mandatory {freshnessHours}-hour confirmation checks on sample records. Distinct from AWS Relief Requests.
          </p>
        </div>

        {reports.map(report => {
          const demoLocation = getDistributionLocation(report.locationId)
          const result = assess(report, now, WEATHER_LINKS_BY_SITE_ID, forecasts)
          return (
            <article className="assessment-row" key={report.locationId}>
              <div>
                <h3>{report.location}</h3>
                <small>Observed (IST): {formatIstTimestamp(new Date(report.observedAt))}</small>
                <span className={'pill' + (result.requiresConfirmation ? ' warning' : '')}>
                  {result.verified ? 'Verified' : 'Unverified'}{result.requiresConfirmation && ' · Confirm report'}
                </span>
              </div>

              <div>
                <b>{result.unmet} people lacking blankets</b>
                <small>Shelter exposure: <b>{result.exposure}</b></small>
                <div className="age-chips">
                  <span className="age-chip">Children 0–5: {report.children}</span>
                  <span className="age-chip">Adults 60+: {report.older}</span>
                </div>
              </div>

              <div aria-live="polite">
                <div>{result.reasons.join(' · ')}</div>
                <AssessmentWeather
                  demoLocation={demoLocation}
                  weatherContext={result.weatherContext}
                  weatherStatus={weatherStatus}
                />
              </div>

              <ObservationEditor report={report} onSave={save} />
            </article>
          )
        })}
      </section>
    </div>
  )
}
