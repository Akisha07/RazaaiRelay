import { useEffect, useRef, useState } from 'react'
import { assess, exposures, freshnessHours, validateObservation } from './assessment'
import { sites } from './plan'
import { formatIstTimestamp } from './weather'
import { Icon } from './Art'
import './AssessmentSection.css'

// Keys must be confirmed distribution site names, values must be weather location IDs.
const weatherLinks = {}

function initialReports(now) {
  const samples = [
    { children: 6, older: 8, exposure: 'Outdoors', verified: true, hours: 2 },
    { children: 4, older: 10, exposure: 'Indoors', verified: true, hours: 26 },
    { children: 7, older: 2, exposure: 'Partially sheltered', verified: false, hours: 3 },
  ]
  return sites.map(({ name, need }, i) => {
    const { hours, ...fields } = samples[i]
    return { location: name, unmet: need, observedAt: now - hours * 3600000, ...fields }
  })
}

function ObservationEditor({ report, onSave }) {
  const dialog = useRef(null)
  const [error, setError] = useState('')
  const localTime = new Date(report.observedAt + 330 * 60000).toISOString().slice(0, 16)

  function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const updated = {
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

export function AssessmentSection({ forecasts }) {
  const [now, setNow] = useState(Date.now)
  const [reports, setReports] = useState(() => initialReports(now))
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  function save(updated, time) {
    setNow(time)
    setReports(previous => previous.map(item => item.location === updated.location ? updated : item))
  }

  return <section className="card assessment" aria-labelledby="assessment-title">
    <div className="heading">
      <h2 id="assessment-title">Cold-response assessment</h2>
      <p>Fictional reports. Confirm unverified reports and those at least {freshnessHours} hours old. Edits leave planning figures and allocations unchanged.</p>
    </div>
    {reports.map(report => {
      const result = assess(report, now, weatherLinks, forecasts)
      return <article key={report.location}>
        <div>
          <h3>{report.location}</h3>
          <small>{formatIstTimestamp(new Date(report.observedAt))}</small>
          <span className={'pill' + (result.requiresConfirmation ? ' warning' : '')}>
            {result.verified ? 'Verified' : 'Unverified'}{result.requiresConfirmation && ' · Confirm report'}
          </span>
        </div>
        <div><b>{result.unmet} people</b><small>Lacking blankets</small><p>{result.exposure}</p></div>
        <div aria-live="polite">{result.reasons.join(' · ')}<small>{result.weather}</small></div>
        <ObservationEditor report={report} onSave={save}/>
      </article>
    })}
  </section>
}
