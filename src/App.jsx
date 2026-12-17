import { useEffect, useRef, useState } from 'react'
import { inventory, sites, initialPlanning, total, recommend, decide } from './plan'
import { fetchWeather, formatIstTimestamp } from './weather'
import { initialReports, stationUpdate } from './reports'
import { Recommendation } from './Recommendation'
import { WeatherSection } from './WeatherSection'
import { Missions } from './Missions'
import { Pickups } from './Pickups'
import { AssessmentSection } from './AssessmentSection'
import { Icon, Winter } from './Art'
import './App.css'

function toReadyWeatherState(data) {
  return {
    status: 'ready',
    data,
    error: null,
    attemptedAtLabel: data.retrievedAtLabel,
  }
}

function toErrorWeatherState(err) {
  return {
    status: 'error',
    data: null,
    error: err instanceof Error ? err.message : 'Failed to load Open-Meteo weather data.',
    attemptedAtLabel: formatIstTimestamp(new Date()),
  }
}

function subscribeWeatherFetch(signal, onUpdate) {
  fetchWeather({ signal }).then(
    (data) => {
      if (!signal.aborted) {
        onUpdate(toReadyWeatherState(data))
      }
    },
    (err) => {
      if (!signal.aborted && err?.name !== 'AbortError') {
        onUpdate(toErrorWeatherState(err))
      }
    },
  )
}

function App() {
  const dialog = useRef(null)
  const weatherAbortRef = useRef(null)
  const [plan, setPlan] = useState(initialPlanning)
  const { approved, needs, version, drift } = plan
  const [now, setNow] = useState(Date.now)
  const [reports, setReports] = useState(() => initialReports(now))
  const [draft, setDraft] = useState(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  const [weather, setWeather] = useState({
    status: 'loading',
    data: null,
    error: null,
    attemptedAtLabel: null,
  })
  const metrics = [
    ['box', 'Total inventory', inventory],
    ['people', 'Planning need', total(needs)],
    ['check', 'Allocated', total(approved)],
    ['truck', 'Picked up', total(sites.map(site => site.picked))],
  ]

  useEffect(() => {
    const controller = new AbortController()
    weatherAbortRef.current = controller
    subscribeWeatherFetch(controller.signal, setWeather)
    return () => {
      controller.abort()
    }
  }, [])

  function handleRefreshWeather() {
    if (weatherAbortRef.current) {
      weatherAbortRef.current.abort()
    }
    const controller = new AbortController()
    weatherAbortRef.current = controller
    setWeather(prev => ({
      ...prev,
      status: 'loading',
      error: null,
    }))
    subscribeWeatherFetch(controller.signal, setWeather)
  }

  function save(updated, time) {
    setNotice('')
    setNow(time)
    setReports(reports.map(item => item.locationId === updated.locationId ? updated : item))
    if (draft) setNotice('Observation changed. Request a new recommendation.')
    setDraft(null)
  }

  function requestReview(currentPlan, observations) {
    const time = Date.now()
    setNow(time)
    try {
      setDraft(recommend(currentPlan, observations, time))
      setNotice('')
    } catch (error) {
      setDraft(null)
      setNotice(error.message)
    }
  }

  function review(action) {
    try {
      setPlan(decide(plan, draft, reports, Date.now(), action))
      setNotice(action === 'reject' && draft.changed ? 'Revision rejected. Plan v' + version + ' remains approved.' : '')
    } catch (error) {
      setNotice(error.message)
    }
    setDraft(null)
  }

  function updateNeed() {
    const { updated, observations } = stationUpdate(plan, reports, Date.now())
    setReports(observations)
    setPlan(updated)
    requestReview(updated, observations)
    dialog.current.close()
  }

  return <>
    <header><div className="wrap row">
      <div className="brand"><span className="tile"><Icon name="layers" size={25}/></span>Razaai<span>Relay</span></div>
      <div className="profile"><span className="avatar">AS</span><div>Ananya Singh<small>Coordinator</small></div></div>
    </div></header>
    <main className="wrap">
      <section className="hero">
        <Winter/>
        <div><strong><Icon name="snow" size={17}/> Winter relief 2026</strong>
        <h1>Blanket distribution</h1>
        <p>Coordinator dashboard &nbsp;·&nbsp; 3 locations</p></div>
      </section>
      <section className="metrics card">
        {metrics.map(([icon,label,value], i) => <div className="metric" key={label}>
          <span className={'tile tone'+i}><Icon name={icon} size={23}/></span>
          <div>{label}<div className="value"><b>{value}</b> blankets</div></div>
        </div>)}
      </section>
      <p className="note"><Icon name="layers" size={16}/>Local demonstration scenario: 100 blankets held in React state for planning. The AWS-backed collection stock and relief missions are separate and shown below.</p>

      <section className={'guard '+(drift?'warning':'')} aria-live="polite">
        <Icon name="guard" size={27}/>
        <div><h2>Plan-Drift Guard <span className="pill">{drift?'Drift detected':'Plan v' + version + ' approved'}</span></h2>
        <p>{drift ? 'Planning need at Railway Station Area fell from 50 to 20. Plan v1 is outdated.' :
          'Compare field reports with planning demand. Pickups stay protected through every revision.'}</p>
        {notice && <p role="status">{notice}</p>}</div>
        {!draft && <button onClick={()=>requestReview(plan, reports)}>{drift?'Review again':'Recommend allocation'}</button>}
      </section>

      {draft && <Recommendation draft={draft} plan={plan} review={review}/>}

      <section className="card locations">
        <div className="row heading"><h2>Location allocations</h2><span className="pill"><Icon name="check" size={15}/> Plan v{version} · Approved</span></div>
        <div className="grid labels"><span>Location</span><span>Planning need</span><span>Allocated</span><span>Picked up</span><span/></div>
        {sites.map(({name,icon,picked},i)=><div key={name} className="grid site">
          <div className="name"><span className={'tile tone'+[1,0,3][i]}><Icon name={icon}/></span>{name}</div>
          <div><small>Planning need</small>{needs[i]}</div>
          <div><small>Allocated</small><div className="bar">{approved[i]}<meter aria-label={name+' allocation against need'} value={approved[i]} max={Math.max(1, needs[i], approved[i])}/></div></div>
          <div><small>Picked up</small>{picked} {picked>0 && <Icon name="lock" size={15}/>}</div>
          {i===0 && version===1 && !drift && !draft && <button className="secondary" onClick={()=>dialog.current.showModal()}><Icon name="edit" size={15}/>Update need</button>}
        </div>)}
        <div className="grid totals"><span>Total</span><span>{total(needs)}</span><span>{total(approved)}</span><span>{total(sites.map(s=>s.picked))}</span></div>
      </section>
      <p className="note"><Icon name="lock" size={16}/>Picked-up blankets are included in allocations and locked to their location.</p>

      <AssessmentSection reports={reports} now={now} save={save}
        forecasts={weather.status === 'ready' ? weather.data.locations : []}
        weatherStatus={weather.status}
      />
      <Missions />
      <Pickups />
      <WeatherSection weather={weather} onRefresh={handleRefreshWeather} />
    </main>
    <dialog ref={dialog} aria-labelledby="update">
      <h2 id="update">Update verified need</h2>
      <p>Railway Station Area</p>
      <div className="change">50 → 20 blankets</div>
      <p>This demo replaces the Railway Station observation with a fresh verified sample and updates its planning need to 20. Plan v1 stays approved until you approve a new plan.</p>
      <div className="actions"><button className="secondary" onClick={()=>dialog.current.close()}>Cancel</button><button onClick={updateNeed}>Confirm update</button></div>
    </dialog>
  </>
}

export default App
