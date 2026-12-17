import { useEffect, useRef, useState } from 'react'
import { assess, exposures, freshnessHours, validateObservation } from './assessment'
import { WEATHER_LINKS_BY_SITE_ID, getDistributionLocation } from './locations'
import { sites } from './plan'
import { formatIstTimestamp } from './weather'
import { Icon } from './Art'
import './AssessmentSection.css'

const sampleObservationsBySiteId = {
  'railway-station-area': { children: 6, older: 8, exposure: 'Outdoors', verified: true, hours: 2 },
  'hospital-area': { children: 4, older: 10, exposure: 'Indoors', verified: true, hours: 26 },
  'construction-camp': { children: 7, older: 2, exposure: 'Partially sheltered', verified: false, hours: 3 },
}

function initialReports(now) {
  return sites.map(({ id, name, need }) => {
    const { hours, ...fields } = sampleObservationsBySiteId[id]
    return { locationId: id, location: name, unmet: need, observedAt: now - hours * 3600000, ...fields }
  })
}

function formatDemoCoordinates(demoLocation) {
  if (!demoLocation) return null
  return `${demoLocation.latitude.toFixed(4)}° N, ${demoLocation.longitude.toFixed(4)}° E`
}

function AssessmentWeather({ demoLocation, weatherContext, weatherStatus }) {
  const cityLabel = weatherContext.city ?? demoLocation?.demoCity ?? 'Unlinked city'
  const coords = formatDemoCoordinates(demoLocation)
  const coordsText = coords ? ` (${coords})` : ''

  if (weatherStatus === 'loading' && weatherContext.status !== 'linked') {
    return (
      <div className="assessment-weather">
        <small>
          Illustrative demo location: {cityLabel}{coordsText} · Loading Open-Meteo forecast...
        </small>
      </div>
    )
  }

  if (weatherContext.status === 'outdated') {
    return (
      <div className="assessment-weather assessment-weather-warn">
        <small>
          Illustrative demo location: {cityLabel}{coordsText} · Forecast outdated
          {weatherContext.validTimeLabel ? ` (${weatherContext.validTimeLabel})` : ''} · Refresh Weather · Source: {weatherContext.source}
        </small>
      </div>
    )
  }

  if (weatherContext.status !== 'linked') {
    return (
      <div className="assessment-weather assessment-weather-warn">
        <small>
          Illustrative demo location: {cityLabel}{coordsText} · Weather unavailable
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
        <b>{cityLabel}</b>{coordsText} (illustrative demo location) · Temp {tempLabel} · Apparent {apparentLabel} · Valid {validLabel} · Source: {weatherContext.source}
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
    <button className="secondary" aria-label={'Edit observation for ' + report.location}
      onClick={() => {
        setError('')
        dialog.current.querySelector('form').reset()
        dialog.current.showModal()
      }}>
      <Icon name="edit" size={15}/> Edit observation
    </button>
    <dialog ref={dialog} aria-label={'Edit observation for ' + report.location}>
      <h2>{report.location}</h2>
      <form key={JSON.stringify(report)} onSubmit={submit}>
        <label>People lacking adequate blankets
          <input type="number" name="unmet" required min="0" step="1" defaultValue={report.unmet}/>
        </label>
        <small>Include both age groups in the total above.</small>
        <div className="age-fields">
          <label>Children 0–5<input type="number" name="children" required min="0" step="1" defaultValue={report.children}/></label>
          <label>Adults 60+<input type="number" name="older" required min="0" step="1" defaultValue={report.older}/></label>
        </div>
        <label>Exposure<select name="exposure" defaultValue={report.exposure}>
          {exposures.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>Observed at (IST)<input type="datetime-local" required name="time" defaultValue={localTime}/></label>
        <label>Verification<select name="status" defaultValue={report.verified ? 'Verified' : 'Unverified'}>
          <option>Verified</option><option>Unverified</option>
        </select></label>
        {error && <div role="alert">{error}</div>}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => dialog.current.close()}>Cancel</button>
          <button>Save observation</button>
        </div>
      </form>
    </dialog>
  </>
}

export function AssessmentSection({ forecasts, weatherStatus = 'ready' }) {
  const [now, setNow] = useState(Date.now)
  const [reports, setReports] = useState(() => initialReports(now))
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  function save(updated, time) {
    setNow(time)
    setReports(previous => previous.map(item => item.locationId === updated.locationId ? updated : item))
  }

  return <section className="card assessment" aria-labelledby="assessment-title">
    <div className="heading">
      <h2 id="assessment-title">Cold-response assessment</h2>
      <p>Fictional field observations. Confirm unverified reports and those at least {freshnessHours} hours old. Linked cities are illustrative demo locations, not verified relief sites; editing observations leaves planning demand and allocations unchanged.</p>
    </div>
    {reports.map(report => {
      const demoLocation = getDistributionLocation(report.locationId)
      const result = assess(report, now, WEATHER_LINKS_BY_SITE_ID, forecasts)
      return <article key={report.locationId}>
        <div>
          <h3>{report.location}</h3>
          <small>{formatIstTimestamp(new Date(report.observedAt))}</small>
          <span className={'pill' + (result.requiresConfirmation ? ' warning' : '')}>
            {result.verified ? 'Verified' : 'Unverified'}{result.requiresConfirmation && ' · Confirm report'}
          </span>
        </div>
        <div><b>{result.unmet} people</b><small>Lacking blankets</small><p>{result.exposure}</p></div>
        <div aria-live="polite">
          {result.reasons.join(' · ')}
          <AssessmentWeather
            demoLocation={demoLocation}
            weatherContext={result.weatherContext}
            weatherStatus={weatherStatus}
          />
        </div>
        <ObservationEditor report={report} onSave={save}/>
      </article>
    })}
  </section>
}
